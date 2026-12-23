import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { MatchState } from '../shared/types/index.js';
import type { ServerConfig } from './config.js';
import type { ServerLogger } from './logger.js';
import type { MetricsTracker } from './metrics.js';
import { detectLanInterfaces, pickPrimaryLanIp } from './network-info.js';
import { renderQrSvg } from './qrcode.js';
import type { ReplayStore } from './replay-store.js';
import type { RoomManager } from './room-manager.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

interface AdminWsClient {
  ws: WebSocket;
  subscribedRooms: Set<string>;
}

function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isAllowedAdminHost(hostHeader: string | undefined, adminPort: number): boolean {
  if (!hostHeader) return false;
  const h = hostHeader.toLowerCase();
  return (
    h === `127.0.0.1:${adminPort}` ||
    h === `localhost:${adminPort}` ||
    h === `[::1]:${adminPort}`
  );
}

function isAllowedAdminOrigin(originHeader: string | undefined, adminPort: number): boolean {
  if (!originHeader) return true; // Direct non-browser curl/same-origin navigation without Origin
  try {
    const u = new URL(originHeader);
    const validHost = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
    const validPort = String(u.port) === String(adminPort);
    return validHost && validPort && u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Strictly Loopback-Only Administration Center & Live Spectator Server.
 * Bound exclusively to 127.0.0.1 and protected against cross-site requests,
 * DNS rebinding, and unauthorized LAN access.
 */
export class AdminServer {
  private readonly config: ServerConfig;
  private readonly roomManager: RoomManager;
  private readonly metrics: MetricsTracker;
  private readonly replayStore: ReplayStore;
  private readonly logger: ServerLogger;
  private readonly onShutdownRequest: () => void;
  public readonly adminToken: string;
  public readonly httpServer: Server;
  public readonly wss: WebSocketServer;
  private clients = new Map<WebSocket, AdminWsClient>();
  private statusBroadcastTimer: NodeJS.Timeout | null = null;

  constructor(
    config: ServerConfig,
    roomManager: RoomManager,
    metrics: MetricsTracker,
    replayStore: ReplayStore,
    logger: ServerLogger,
    onShutdownRequest: () => void,
  ) {
    this.config = config;
    this.roomManager = roomManager;
    this.metrics = metrics;
    this.replayStore = replayStore;
    this.logger = logger;
    this.onShutdownRequest = onShutdownRequest;
    this.adminToken = randomBytes(24).toString('hex');

    this.httpServer = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

    this.httpServer.on('upgrade', (req, socket, head) => {
      if (
        !isLoopbackAddress(req.socket.remoteAddress) ||
        !isAllowedAdminHost(req.headers.host, this.config.adminPort) ||
        !isAllowedAdminOrigin(req.headers.origin, this.config.adminPort)
      ) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const fullUrl = new URL(req.url ?? '/', `http://127.0.0.1:${this.config.adminPort}`);
      if (fullUrl.pathname !== '/admin-ws' || fullUrl.searchParams.get('token') !== this.adminToken) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleAdminWs(ws);
      });
    });

    // Wire live match states from RoomManager directly to subscribed admin spectators
    this.roomManager.setSpectatorListener((roomId, matchId, state) => {
      this.broadcastSpectatorFrame(roomId, matchId, state);
    });
    this.roomManager.setStatusChangeListener(() => {
      this.broadcastAdminStatus();
    });
  }

  public start(): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      this.httpServer.once('error', reject);
      // STRICTLY 127.0.0.1 loopback binding
      this.httpServer.listen(this.config.adminPort, '127.0.0.1', () => {
        this.httpServer.removeListener('error', reject);
        this.logger.info('admin', `Admin Center bound strictly to http://127.0.0.1:${this.config.adminPort}`);
        this.statusBroadcastTimer = setInterval(() => this.broadcastAdminStatus(), 1500);
        this.statusBroadcastTimer.unref();
        resolvePromise();
      });
    });
  }

  public stop(): Promise<void> {
    if (this.statusBroadcastTimer) {
      clearInterval(this.statusBroadcastTimer);
      this.statusBroadcastTimer = null;
    }
    return new Promise((resolvePromise) => {
      for (const client of this.wss.clients) {
        try {
          client.close(1001, 'Admin server stopping');
        } catch {
          // ignore
        }
      }
      this.clients.clear();
      this.wss.close(() => {
        this.httpServer.close(() => resolvePromise());
      });
    });
  }

  private handleAdminWs(ws: WebSocket): void {
    const entry: AdminWsClient = { ws, subscribedRooms: new Set() };
    this.clients.set(ws, entry);

    // Send immediate status snapshot
    ws.send(JSON.stringify({ type: 'admin_status', data: this.buildStatusPayload() }));

    ws.on('message', (buf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }
      // Spectators can ONLY subscribe/unsubscribe to rooms — never send combat inputs!
      if (msg.type === 'subscribe' && Array.isArray(msg.roomIds)) {
        const nextSet = new Set<string>();
        for (const rid of msg.roomIds.slice(0, 4)) {
          if (typeof rid === 'string') nextSet.add(rid);
        }
        entry.subscribedRooms = nextSet;
        this.syncSpectatorCounts();

        // Immediately send latest state of subscribed matches
        for (const rid of nextSet) {
          const st = this.roomManager.getRoomMatchState(rid);
          if (st) {
            ws.send(JSON.stringify({ type: 'spectator_state', roomId: rid, matchId: st.matchId, state: st }));
          }
        }
      }
    });

    ws.on('close', () => {
      this.clients.delete(ws);
      this.syncSpectatorCounts();
    });
  }

  private syncSpectatorCounts(): void {
    const counts = new Map<string, number>();
    for (const c of this.clients.values()) {
      for (const rid of c.subscribedRooms) {
        counts.set(rid, (counts.get(rid) ?? 0) + 1);
      }
    }
    for (const r of this.roomManager.getRoomSummaries()) {
      this.roomManager.setSpectatorCount(r.roomId, counts.get(r.roomId) ?? 0);
    }
  }

  private broadcastSpectatorFrame(roomId: string, matchId: string, state: MatchState): void {
    if (this.clients.size === 0) return;
    let payload: string | null = null;
    for (const c of this.clients.values()) {
      if (c.ws.readyState === 1 && c.subscribedRooms.has(roomId)) {
        if (!payload) {
          payload = JSON.stringify({ type: 'spectator_state', roomId, matchId, state });
        }
        c.ws.send(payload);
      }
    }
  }

  private broadcastAdminStatus(): void {
    if (this.clients.size === 0) return;
    const payload = JSON.stringify({ type: 'admin_status', data: this.buildStatusPayload() });
    for (const c of this.clients.values()) {
      if (c.ws.readyState === 1) {
        c.ws.send(payload);
      }
    }
  }

  public buildStatusPayload() {
    const interfaces = detectLanInterfaces();
    const primaryIp = pickPrimaryLanIp(this.config.lanHost);
    const gameUrl = primaryIp
      ? `http://${primaryIp}:${this.config.lanPort}`
      : `http://127.0.0.1:${this.config.lanPort}`;
    const players = this.roomManager.getAdminPlayers();
    const rooms = this.roomManager.getRoomSummaries();
    const activeMatches = this.roomManager.getActiveMatches();
    const waitingPlayers = players.filter((p) => p.connected && !p.roomId).length;

    return {
      status: 'running',
      version: this.config.version,
      internetRequired: false,
      lanHost: this.config.lanHost,
      lanPort: this.config.lanPort,
      adminPort: this.config.adminPort,
      primaryIp,
      interfaces,
      gameUrl,
      adminUrl: `http://127.0.0.1:${this.config.adminPort}`,
      qrSvg: renderQrSvg(gameUrl, 5),
      config: {
        maxPlayers: this.config.maxPlayers,
        maxRooms: this.config.maxRooms,
        acceptingPlayers: this.config.acceptingPlayers,
        recordingEnabled: this.config.recordingEnabled,
      },
      counts: {
        connectedPlayers: this.roomManager.getConnectedCount(),
        totalKnownPlayers: players.length,
        waitingPlayers,
        availableRooms: rooms.length,
        activeMatches: activeMatches.length,
        errorCount: this.logger.errorCount,
      },
      metrics: this.metrics.getSnapshot(),
      players,
      rooms,
      activeMatches,
      logs: this.logger.getRecent(60),
    };
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    // 1. Strict Loopback + Host + Origin protection
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden: Loopback access only');
      return;
    }
    if (!isAllowedAdminHost(req.headers.host, this.config.adminPort)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden: Invalid Host header');
      return;
    }
    if (!isAllowedAdminOrigin(req.headers.origin, this.config.adminPort)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden: Cross-origin request blocked');
      return;
    }

    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.config.adminPort}`);
    const path = url.pathname;

    // 2. Mutating API calls require ephemeral X-Admin-Token header
    if (path.startsWith('/api/')) {
      const isMutating = req.method === 'POST' || req.method === 'DELETE' || req.method === 'PUT';
      if (isMutating && req.headers['x-admin-token'] !== this.adminToken) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing or invalid X-Admin-Token' }));
        return;
      }
      this.handleApi(req, res, path);
      return;
    }

    // 3. Static Admin UI + Game Assets (so Live Spectator & Replay Player reuse game sprites!)
    this.serveAdminStatic(req, res, path);
  }

  private async handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const sendJson = (code: number, data: unknown) => {
      res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'GET' && path === '/api/status') {
      sendJson(200, this.buildStatusPayload());
      return;
    }

    if (req.method === 'GET' && path === '/api/diagnostics') {
      const status = this.buildStatusPayload();
      sendJson(200, {
        reportType: 'pixel-fights-server-diagnostics',
        generatedAt: new Date().toISOString(),
        serverVersion: status.version,
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        config: status.config,
        counts: status.counts,
        metrics: status.metrics,
        activeMatches: status.activeMatches,
        rooms: status.rooms,
        recentLogs: this.logger.getRecent(150),
      });
      return;
    }

    if (req.method === 'GET' && path === '/api/replays') {
      sendJson(200, { replays: this.replayStore.listReplays() });
      return;
    }

    const replayMatch = path.match(/^\/api\/replays\/([a-zA-Z0-9_-]{4,64})$/);
    if (replayMatch) {
      const matchId = replayMatch[1];
      if (req.method === 'GET') {
        const loaded = this.replayStore.loadReplay(matchId);
        if (!loaded.ok) {
          sendJson(404, { error: loaded.error });
          return;
        }
        sendJson(200, loaded.data);
        return;
      }
      if (req.method === 'DELETE') {
        const ok = this.replayStore.deleteReplay(matchId);
        sendJson(ok ? 200 : 404, { deleted: ok });
        return;
      }
    }

    const closeRoomMatch = path.match(/^\/api\/rooms\/([a-zA-Z0-9_-]{3,24})\/close$/);
    if (req.method === 'POST' && closeRoomMatch) {
      const ok = this.roomManager.adminCloseRoom(closeRoomMatch[1]);
      sendJson(ok ? 200 : 404, { closed: ok });
      return;
    }

    const termMatch = path.match(/^\/api\/matches\/([a-zA-Z0-9_-]{4,64})\/terminate$/);
    if (req.method === 'POST' && termMatch) {
      const ok = this.roomManager.adminTerminateMatch(termMatch[1]);
      sendJson(ok ? 200 : 404, { terminated: ok });
      return;
    }

    const kickMatch = path.match(/^\/api\/players\/([a-zA-Z0-9_-]{3,32})\/kick$/);
    if (req.method === 'POST' && kickMatch) {
      const ok = this.roomManager.adminKickPlayer(kickMatch[1]);
      sendJson(ok ? 200 : 404, { kicked: ok });
      return;
    }

    if (req.method === 'POST' && path === '/api/config') {
      const body = await this.readJsonBody(req);
      if (!body) {
        sendJson(400, { error: 'Invalid JSON body' });
        return;
      }
      if (typeof body.maxPlayers === 'number' && body.maxPlayers >= 2 && body.maxPlayers <= 64) {
        this.config.maxPlayers = Math.floor(body.maxPlayers);
      }
      if (typeof body.maxRooms === 'number' && body.maxRooms >= 1 && body.maxRooms <= 32) {
        this.config.maxRooms = Math.floor(body.maxRooms);
      }
      if (typeof body.acceptingPlayers === 'boolean') {
        this.config.acceptingPlayers = body.acceptingPlayers;
      }
      if (typeof body.recordingEnabled === 'boolean') {
        this.config.recordingEnabled = body.recordingEnabled;
      }
      this.logger.info('admin', `Updated config: maxPlayers=${this.config.maxPlayers}, accepting=${this.config.acceptingPlayers}, recording=${this.config.recordingEnabled}`);
      this.broadcastAdminStatus();
      sendJson(200, { config: this.buildStatusPayload().config });
      return;
    }

    if (req.method === 'POST' && path === '/api/shutdown') {
      this.logger.warn('admin', 'Safe shutdown requested via Administration Center.');
      sendJson(200, { shuttingDown: true });
      setTimeout(() => this.onShutdownRequest(), 250);
      return;
    }

    sendJson(404, { error: 'Not Found' });
  }

  private readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
    return new Promise((resolvePromise) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk.toString('utf8');
        if (raw.length > 8192) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            resolvePromise(parsed as Record<string, unknown>);
          } else {
            resolvePromise(null);
          }
        } catch {
          resolvePromise(null);
        }
      });
      req.on('error', () => resolvePromise(null));
    });
  }

  private serveAdminStatic(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }
    if (pathname.includes('..')) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const distRoot = resolve(this.config.clientDistDir);
    const rel = pathname === '/' || pathname === '/index.html' ? 'admin/index.html' : pathname.replace(/^\/+/, '');
    const full = resolve(distRoot, normalize(rel));
    if (!full.startsWith(distRoot + sep) || !existsSync(full) || !statSync(full).isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const ext = extname(full).toLowerCase();
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';

    if (rel === 'admin/index.html') {
      // Inject ephemeral per-launch admin token safely into the loopback-only HTML page
      let html = readFileSync(full, 'utf8');
      html = html.replace(
        '</head>',
        `<meta name="pf-admin-token" content="${this.adminToken}" /></head>`,
      );
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(html);
      return;
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': rel.startsWith('assets/') ? 'public, max-age=3600' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(readFileSync(full));
  }
}
