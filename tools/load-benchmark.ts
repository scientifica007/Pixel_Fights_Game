/**
 * Automated 8-Scenario Server Resource & Load Benchmark for PIXEL FIGHTS LAN Server.
 * Measures real CPU%, RAM RSS/Heap, Event Loop Delay, Tick Duration, Msg/s, and Bytes/s
 * across every scenario listed in Section 31 (using automated WebSocket load clients).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import WebSocket from 'ws';
import { AIController } from '../shared/ai/ai-controller.js';
import { encodeInputMask } from '../shared/combat-engine/input-mask.js';
import type { ServerToClientMessage } from '../shared/protocol/messages.js';
import { ReplayPlayer, verifyReplayDeterminism } from '../shared/replay/replay.js';
import type { FighterId, MatchState } from '../shared/types/index.js';
import { startPixelFightsServer } from '../server/index.js';

interface BotClient {
  ws: WebSocket;
  nickname: string;
  slot: 0 | 1;
  roomId: string | null;
  ai: AIController;
  seq: number;
  close: () => Promise<void>;
}

async function spawnBot(lanPort: number, nickname: string, slot: 0 | 1, seed: number): Promise<BotClient> {
  const ws = new WebSocket(`ws://127.0.0.1:${lanPort}/ws`);
  await new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('error', rej);
  });

  const bot: BotClient = {
    ws,
    nickname,
    slot,
    roomId: null,
    ai: new AIController(slot, 'normal', seed),
    seq: 0,
    close: () =>
      new Promise((res) => {
        if (ws.readyState === WebSocket.CLOSED) return res();
        ws.once('close', () => res());
        ws.close();
      }),
  };

  ws.on('message', (buf) => {
    const msg = JSON.parse(buf.toString('utf8')) as ServerToClientMessage;
    if (msg.type === 'room_update') {
      bot.roomId = msg.room.roomId;
    } else if (msg.type === 'match_state' || msg.type === 'match_start') {
      const inp = bot.ai.nextInput(msg.state as MatchState);
      bot.seq += 1;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', seq: bot.seq, mask: encodeInputMask(inp) }));
      }
    }
  });

  ws.send(JSON.stringify({ type: 'hello', nickname }));
  await new Promise((r) => setTimeout(r, 80));
  return bot;
}

async function startMatchPair(
  lanPort: number,
  idx: number,
  f0: FighterId,
  f1: FighterId,
): Promise<{ bots: [BotClient, BotClient]; roomId: string }> {
  const b0 = await spawnBot(lanPort, `Bot${idx}A`, 0, 100 + idx * 11);
  const b1 = await spawnBot(lanPort, `Bot${idx}B`, 1, 200 + idx * 17);

  b0.ws.send(JSON.stringify({ type: 'create_room', roomName: `LoadRoom${idx}`, arenaId: 'neon_city', fighterId: f0 }));
  await new Promise((r) => setTimeout(r, 120));
  const roomId = b0.roomId!;
  b1.ws.send(JSON.stringify({ type: 'join_room', roomId, fighterId: f1 }));
  await new Promise((r) => setTimeout(r, 100));
  b0.ws.send(JSON.stringify({ type: 'set_ready', ready: true }));
  b1.ws.send(JSON.stringify({ type: 'set_ready', ready: true }));
  await new Promise((r) => setTimeout(r, 150));
  return { bots: [b0, b1], roomId };
}

async function main() {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pf-bench-'));
  const lanPort = 18180;
  const adminPort = 18181;
  const results: Array<Record<string, unknown>> = [];

  const srv = await startPixelFightsServer(
    {
      lanHost: '0.0.0.0',
      lanPort,
      adminHost: '127.0.0.1',
      adminPort,
      maxPlayers: 20,
      maxRooms: 10,
      acceptingPlayers: true,
      recordingEnabled: true,
      clientDistDir: resolve(process.cwd(), 'dist-client'),
      replaysDir: tmpDir,
      pidFile: join(tmpDir, 'bench.pid'),
      version: '1.0.0',
    },
    { silent: true, managePidFile: false, handleSignals: false },
  );

  const sampleScenario = async (name: string, waitMs = 2500) => {
    await new Promise((r) => setTimeout(r, waitMs));
    const m = srv.metrics.getSnapshot();
    const row = {
      scenario: name,
      connectedClients: srv.roomManager.getConnectedCount(),
      activeRooms: srv.roomManager.getRoomSummaries().length,
      activeMatches: srv.roomManager.getActiveMatches().length,
      cpuPercent: m.cpuPercent,
      ramRssMb: m.ramRssMb,
      ramHeapUsedMb: m.ramHeapUsedMb,
      tickAvgMs: m.tickDurationMsAvg,
      tickMaxMs: m.tickDurationMsMax,
      eventLoopDelayMs: m.eventLoopDelayMs,
      msgPerSec: m.messagesPerSecond,
      kbPerSec: Number((m.bytesPerSecond / 1024).toFixed(2)),
      errors: srv.logger.errorCount,
    };
    results.push(row);
    console.log(JSON.stringify(row));
  };

  try {
    // 1. Idle (0 players)
    await sampleScenario('1. Idle (0 players)', 2200);

    // 2. 2 players connected in lobby (no match)
    const lobbyA = await spawnBot(lanPort, 'LobbyA', 0, 1);
    const lobbyB = await spawnBot(lanPort, 'LobbyB', 1, 2);
    await sampleScenario('2. 2 players (lobby, no match)', 2200);
    await Promise.all([lobbyA.close(), lobbyB.close()]);
    await new Promise((r) => setTimeout(r, 200));

    // 3. 1 active match
    const p1 = await startMatchPair(lanPort, 1, 'atlas', 'kage');
    await sampleScenario('3. 1 active match (2 players)', 3000);

    // 6. 1 active match + live spectator
    const spec1 = new WebSocket(`ws://127.0.0.1:${adminPort}/admin-ws?token=${encodeURIComponent(srv.adminServer.adminToken)}`);
    await new Promise<void>((res) => spec1.once('open', () => res()));
    spec1.send(JSON.stringify({ type: 'subscribe', roomIds: [p1.roomId] }));
    await sampleScenario('6. 1 active match + live spectator', 2500);
    spec1.close();

    // 4. 2 simultaneous matches (4 players)
    const p2 = await startMatchPair(lanPort, 2, 'zephyr', 'ignis');
    await sampleScenario('4. 2 simultaneous matches (4 players)', 2800);

    // 5. 4 simultaneous matches (8 players)
    const p3 = await startMatchPair(lanPort, 3, 'aegis', 'fenrir');
    const p4 = await startMatchPair(lanPort, 4, 'kage', 'atlas');
    await sampleScenario('5. 4 simultaneous matches (8 players)', 3000);

    // 7. 4 simultaneous matches + multi-match 2x2 spectator
    const spec4 = new WebSocket(`ws://127.0.0.1:${adminPort}/admin-ws?token=${encodeURIComponent(srv.adminServer.adminToken)}`);
    await new Promise<void>((res) => spec4.once('open', () => res()));
    spec4.send(JSON.stringify({ type: 'subscribe', roomIds: [p1.roomId, p2.roomId, p3.roomId, p4.roomId] }));
    await sampleScenario('7. 4 simultaneous matches + 2x2 spectator', 3000);
    spec4.close();

    // 8. Replay recording & playback measurement
    const active = srv.roomManager.getActiveMatches();
    for (const m of active) {
      srv.roomManager.adminTerminateMatch(m.matchId);
    }
    await new Promise((r) => setTimeout(r, 300));
    const replays = srv.replayStore.listReplays();
    const t0 = performance.now();
    let replaySummary = 'no replay saved';
    if (replays.length > 0) {
      const loaded = srv.replayStore.loadReplay(replays[0].matchId);
      if (loaded.ok) {
        const det = verifyReplayDeterminism(loaded.data);
        const rp = new ReplayPlayer(loaded.data);
        while (!rp.isFinished()) rp.stepOneTick();
        const elapsed = Number((performance.now() - t0).toFixed(2));
        replaySummary = `replayed ${loaded.data.durationTicks} ticks in ${elapsed}ms (deterministic=${det.deterministic}, size=${replays[0].fileSizeBytes}B)`;
      }
    }
    await sampleScenario(`8. Replay recording & playback (${replaySummary})`, 1200);

    await Promise.all([
      ...p1.bots.map((b) => b.close()),
      ...p2.bots.map((b) => b.close()),
      ...p3.bots.map((b) => b.close()),
      ...p4.bots.map((b) => b.close()),
    ]);
  } finally {
    await srv.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
