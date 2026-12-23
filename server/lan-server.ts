import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, normalize, resolve, sep } from 'node:path';
import { WebSocketServer } from 'ws';
import { MAX_WS_MESSAGE_BYTES } from '../shared/protocol/messages.js';
import type { ServerConfig } from './config.js';
import type { ServerLogger } from './logger.js';
import type { RoomManager } from './room-manager.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/**
 * Public LAN HTTP + WebSocket Server.
 * Strictly serves only the game client assets and /ws multiplayer endpoint.
 * NEVER serves admin UI, admin APIs, server files, or replays.
 */
export class LanServer {
  private readonly config: ServerConfig;
  private readonly roomManager: RoomManager;
  private readonly logger: ServerLogger;
  public readonly httpServer: Server;
  public readonly wss: WebSocketServer;

  constructor(config: ServerConfig, roomManager: RoomManager, logger: ServerLogger) {
    this.config = config;
    this.roomManager = roomManager;
    this.logger = logger;

    this.httpServer = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_WS_MESSAGE_BYTES,
    });

    this.httpServer.on('upgrade', (req, socket, head) => {
      const urlPath = (req.url ?? '/').split('?')[0];
      if (urlPath !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        const ip = req.socket.remoteAddress ?? 'unknown';
        this.roomManager.handleConnection(ws, ip);
      });
    });
  }

  public start(): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(this.config.lanPort, this.config.lanHost, () => {
        this.httpServer.removeListener('error', reject);
        this.logger.info('lan', `LAN game server listening on http://${this.config.lanHost}:${this.config.lanPort}`);
        resolvePromise();
      });
    });
  }

  public stop(): Promise<void> {
    return new Promise((resolvePromise) => {
      for (const client of this.wss.clients) {
        try {
          client.close(1001, 'Server stopping');
        } catch {
          // ignore
        }
      }
      this.wss.close(() => {
        this.httpServer.close(() => resolvePromise());
      });
    });
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain' });
      res.end('Method Not Allowed');
      return;
    }

    const rawPath = (req.url ?? '/').split('?')[0];
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }

    // Explicitly block any admin or api path on the public LAN port!
    if (
      decodedPath.startsWith('/admin') ||
      decodedPath.startsWith('/api') ||
      decodedPath.startsWith('/replays') ||
      decodedPath.includes('..')
    ) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    // Lightweight health endpoint for status check
    if (decodedPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ status: 'ok', version: this.config.version }));
      return;
    }

    const distRoot = resolve(this.config.clientDistDir);
    const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');

    // Try exact path first, then fallback to client/index.html only for root
    let candidate = resolve(distRoot, normalize(relPath));
    if (!candidate.startsWith(distRoot + sep) && candidate !== distRoot) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (!existsSync(candidate) || !statSync(candidate).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    const ext = extname(candidate).toLowerCase();
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    const isAsset = relPath.startsWith('assets/');

    res.writeHead(200, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': isAsset ? 'public, max-age=3600' : 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(readFileSync(candidate));
  }
}
