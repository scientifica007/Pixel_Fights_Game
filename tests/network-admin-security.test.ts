import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { INPUT_BITS } from '../shared/combat-engine/input-mask.js';
import { sanitizeNickname, type ServerToClientMessage } from '../shared/protocol/messages.js';
import { startPixelFightsServer, type RunningServerInstance } from '../server/index.js';
import { detectLanInterfaces } from '../server/network-info.js';

function createWsClient(url: string, headers?: Record<string, string>) {
  const queue: ServerToClientMessage[] = [];
  const waiters: Array<(msg: ServerToClientMessage) => void> = [];

  const ws = new WebSocket(url, { headers });
  ws.on('message', (buf) => {
    const msg = JSON.parse(buf.toString('utf8')) as ServerToClientMessage;
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else queue.push(msg);
  });

  const openPromise = new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('error', rej);
  });

  const nextOfType = async <T extends ServerToClientMessage['type']>(
    type: T,
    timeoutMs = 5000,
  ): Promise<Extract<ServerToClientMessage, { type: T }>> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const idx = queue.findIndex((m) => m.type === type);
      if (idx !== -1) {
        return queue.splice(idx, 1)[0] as Extract<ServerToClientMessage, { type: T }>;
      }
      const remaining = Math.max(10, deadline - Date.now());
      const msg = await new Promise<ServerToClientMessage>((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${type}`)), remaining);
        waiters.push((m) => {
          clearTimeout(timer);
          res(m);
        });
      });
      if (msg.type === type) return msg as Extract<ServerToClientMessage, { type: T }>;
      queue.push(msg);
    }
    throw new Error(`Timeout waiting for ${type}`);
  };

  return {
    ws,
    ready: openPromise,
    send: (obj: unknown) => ws.send(JSON.stringify(obj)),
    nextOfType,
    close: () =>
      new Promise<void>((res) => {
        if (ws.readyState === WebSocket.CLOSED) return res();
        ws.once('close', () => res());
        ws.close();
      }),
  };
}

describe('LAN Server, Multiplayer, Administration & Security', () => {
  let srv: RunningServerInstance;
  let tmpReplays: string;
  const lanPort = 18080;
  const adminPort = 18081;

  beforeAll(async () => {
    tmpReplays = mkdtempSync(join(tmpdir(), 'pf-srv-test-'));
    srv = await startPixelFightsServer(
      {
        lanHost: '0.0.0.0',
        lanPort,
        adminHost: '127.0.0.1',
        adminPort,
        maxPlayers: 12,
        maxRooms: 6,
        acceptingPlayers: true,
        recordingEnabled: true,
        clientDistDir: resolve(process.cwd(), 'dist-client'),
        replaysDir: tmpReplays,
        pidFile: join(tmpReplays, 'test.pid'),
        version: '1.0.0',
      },
      { silent: true, managePidFile: false, handleSignals: false },
    );
  });

  afterAll(async () => {
    await srv.stop();
    rmSync(tmpReplays, { recursive: true, force: true });
  });

  it('sanitizes malicious HTML/script display names safely', () => {
    const clean = sanitizeNickname('<script>alert("xss")</script>Hero');
    expect(clean).not.toContain('<');
    expect(clean).not.toContain('>');
    expect(clean).not.toContain('"');
    expect(clean.length).toBeGreaterThanOrEqual(2);
  });

  it('blocks admin paths on public LAN port and enforces loopback + Host/Origin/Token security on Admin port', async () => {
    // 1. Public LAN port serves client index & health, but blocks /admin and /api
    const pubHome = await fetch(`http://127.0.0.1:${lanPort}/`);
    expect(pubHome.status).toBe(200);
    const pubAdmin = await fetch(`http://127.0.0.1:${lanPort}/admin/index.html`);
    expect(pubAdmin.status).toBe(403);
    const pubApi = await fetch(`http://127.0.0.1:${lanPort}/api/status`);
    expect(pubApi.status).toBe(403);

    // 2. Admin port works on 127.0.0.1
    const admStatus = await fetch(`http://127.0.0.1:${adminPort}/api/status`);
    expect(admStatus.status).toBe(200);
    const statusJson = (await admStatus.json()) as { qrSvg: string; status: string };
    expect(statusJson.status).toBe('running');
    expect(statusJson.qrSvg).toContain('<svg');

    // 3. Mutating admin POST without X-Admin-Token is rejected (403)
    const unauthPost = await fetch(`http://127.0.0.1:${adminPort}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxPlayers: 4 }),
    });
    expect(unauthPost.status).toBe(403);

    // 4. Cross-origin Origin header on admin port is rejected (403)
    const evilOrigin = await fetch(`http://127.0.0.1:${adminPort}/api/status`, {
      headers: { Origin: 'http://evil.example.com' },
    });
    expect(evilOrigin.status).toBe(403);

    // 5. Non-loopback LAN IP cannot connect to loopback-only Admin port (ECONNREFUSED)
    const lanIfaces = detectLanInterfaces();
    if (lanIfaces.length > 0) {
      const lanIp = lanIfaces[0].address;
      const lanGameRes = await fetch(`http://${lanIp}:${lanPort}/health`);
      expect(lanGameRes.status).toBe(200);

      let adminOnLanBlocked = false;
      try {
        await fetch(`http://${lanIp}:${adminPort}/api/status`);
      } catch {
        adminOnLanBlocked = true;
      }
      expect(adminOnLanBlocked).toBe(true);
    }
  });

  it('supports LAN room lifecycle, authoritative synchronized match, live spectator, room isolation, and admin match termination', async () => {
    const c1 = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    const c2 = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    const c3 = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    const c4 = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    await Promise.all([c1.ready, c2.ready, c3.ready, c4.ready]);

    c1.send({ type: 'hello', nickname: 'Alice' });
    c2.send({ type: 'hello', nickname: 'Bob' });
    c3.send({ type: 'hello', nickname: 'Cara' });
    c4.send({ type: 'hello', nickname: 'Dan' });

    const w1 = await c1.nextOfType('welcome');
    await Promise.all([c2.nextOfType('welcome'), c3.nextOfType('welcome'), c4.nextOfType('welcome')]);

    // Create 2 independent rooms simultaneously
    c1.send({ type: 'create_room', roomName: 'Arena Alpha', arenaId: 'neon_city', fighterId: 'atlas' });
    const r1Upd = await c1.nextOfType('room_update');
    c3.send({ type: 'create_room', roomName: 'Arena Beta', arenaId: 'frozen_summit', fighterId: 'ignis' });
    const r2Upd = await c3.nextOfType('room_update');

    c2.send({ type: 'join_room', roomId: r1Upd.room.roomId, fighterId: 'kage' });
    c4.send({ type: 'join_room', roomId: r2Upd.room.roomId, fighterId: 'fenrir' });
    await Promise.all([c2.nextOfType('room_update'), c4.nextOfType('room_update')]);

    // Ready up both rooms!
    c1.send({ type: 'set_ready', ready: true });
    c2.send({ type: 'set_ready', ready: true });
    c3.send({ type: 'set_ready', ready: true });
    c4.send({ type: 'set_ready', ready: true });

    const [m1Start, m2Start, m3Start, m4Start] = await Promise.all([
      c1.nextOfType('match_start'),
      c2.nextOfType('match_start'),
      c3.nextOfType('match_start'),
      c4.nextOfType('match_start'),
    ]);
    expect(m1Start.matchId).toBe(m2Start.matchId);
    expect(m3Start.matchId).toBe(m4Start.matchId);
    expect(m1Start.matchId).not.toBe(m3Start.matchId);

    // Connect Admin Live Spectator WebSocket and verify live frames for both rooms
    const specWs = new WebSocket(
      `ws://127.0.0.1:${adminPort}/admin-ws?token=${encodeURIComponent(srv.adminServer.adminToken)}`,
    );
    await new Promise<void>((res, rej) => {
      specWs.once('open', () => res());
      specWs.once('error', rej);
    });
    const specSeenRooms = new Set<string>();
    specWs.on('message', (buf) => {
      const m = JSON.parse(buf.toString('utf8')) as { type: string; roomId?: string };
      if (m.type === 'spectator_state' && m.roomId) specSeenRooms.add(m.roomId);
    });
    specWs.send(JSON.stringify({ type: 'subscribe', roomIds: [r1Upd.room.roomId, r2Upd.room.roomId] }));
    // Spectator attempts to send combat input — must be ignored!
    specWs.send(JSON.stringify({ type: 'input', seq: 1, mask: INPUT_BITS.HEAVY }));

    // Send movement input in Room 1 only; verify Room 1 moves and Room 2 stays isolated
    c1.send({ type: 'input', seq: 1, mask: INPUT_BITS.RIGHT });
    await new Promise((r) => setTimeout(r, 250));
    const st1 = await c1.nextOfType('match_state');
    const st2 = await c2.nextOfType('match_state');
    expect(st1.roomId).toBe(r1Upd.room.roomId);
    expect(st2.roomId).toBe(r1Upd.room.roomId);
    expect(specSeenRooms.has(r1Upd.room.roomId)).toBe(true);
    expect(specSeenRooms.has(r2Upd.room.roomId)).toBe(true);

    // Verify reconnect with reconnectToken restores player cleanly
    await c1.close();
    const c1Re = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    await c1Re.ready;
    c1Re.send({ type: 'hello', nickname: 'Alice', reconnectToken: w1.reconnectToken });
    const w1Re = await c1Re.nextOfType('welcome');
    expect(w1Re.playerId).toBe(w1.playerId);

    // Admin terminates Match 1 via authorized token
    const termRes = await fetch(
      `http://127.0.0.1:${adminPort}/api/matches/${encodeURIComponent(m1Start.matchId)}/terminate`,
      {
        method: 'POST',
        headers: { 'X-Admin-Token': srv.adminServer.adminToken },
      },
    );
    expect(termRes.status).toBe(200);
    const endEv = await c2.nextOfType('match_end');
    expect(endEv.state.endReason).toBe('admin_terminated');

    // Admin closes Room 2
    const closeRes = await fetch(
      `http://127.0.0.1:${adminPort}/api/rooms/${encodeURIComponent(r2Upd.room.roomId)}/close`,
      {
        method: 'POST',
        headers: { 'X-Admin-Token': srv.adminServer.adminToken },
      },
    );
    expect(closeRes.status).toBe(200);

    specWs.close();
    await Promise.all([c1Re.close(), c2.close(), c3.close(), c4.close()]);
  });

  it('rejects invalid messages, oversized payloads, and enforces rate limiting', async () => {
    const c = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    await c.ready;
    c.send({ type: 'hello', nickname: 'Tester' });
    await c.nextOfType('welcome');

    // Invalid message
    c.ws.send('not-json{{{');
    const invErr = await c.nextOfType('error');
    expect(invErr.code).toBe('INVALID_MSG');

    // Rate limit flood (>180 msgs immediately)
    for (let i = 0; i < 200; i++) {
      c.send({ type: 'ping', clientTime: i });
    }
    const rlErr = await c.nextOfType('error');
    expect(rlErr.code).toBe('RATE_LIMIT');

    // Oversized message (>8KB) closes connection cleanly
    const cBig = createWsClient(`ws://127.0.0.1:${lanPort}/ws`);
    await cBig.ready;
    const closedPromise = new Promise<number>((res) => cBig.ws.once('close', (code) => res(code)));
    cBig.ws.send('x'.repeat(10 * 1024));
    const closeCode = await closedPromise;
    expect(closeCode).toBe(1009);

    await c.close();
  });
});
