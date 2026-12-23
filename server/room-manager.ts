import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import { CombatEngine } from '../shared/combat-engine/engine.js';
import { decodeInputMask } from '../shared/combat-engine/input-mask.js';
import {
  MAX_WS_MESSAGE_BYTES,
  parseClientMessage,
  type RoomPlayerInfo,
  type RoomSummary,
  type ServerToClientMessage,
} from '../shared/protocol/messages.js';
import { ReplayRecorder } from '../shared/replay/replay.js';
import {
  TICK_RATE,
  createEmptyInput,
  type ArenaId,
  type FighterId,
  type InputState,
  type MatchState,
} from '../shared/types/index.js';
import type { ServerConfig } from './config.js';
import type { ServerLogger } from './logger.js';
import type { MetricsTracker } from './metrics.js';
import type { ReplayStore } from './replay-store.js';

export interface ConnectedPlayer {
  playerId: string;
  nickname: string;
  reconnectToken: string;
  ws: WebSocket | null;
  remoteIp: string;
  roomId: string | null;
  connectedAt: number;
  lastActivityAt: number;
  disconnectTimer: NodeJS.Timeout | null;
  // Rate limiting (token bucket)
  rateTokens: number;
  lastTokenRefill: number;
  lastSeq: number;
  latencyMs: number;
}

export interface ManagedRoom {
  roomId: string;
  roomName: string;
  arenaId: ArenaId;
  status: 'waiting' | 'in_match' | 'finished';
  players: [RoomPlayerSlot | null, RoomPlayerSlot | null];
  createdAt: number;
  lastActivityAt: number;
  engine: CombatEngine | null;
  recorder: ReplayRecorder | null;
  matchId: string | null;
  currentInputs: [InputState, InputState];
  tickAccumulator: number;
}

interface RoomPlayerSlot {
  playerId: string;
  nickname: string;
  fighterId: FighterId;
  ready: boolean;
}

export interface AdminPlayerView {
  playerId: string;
  nickname: string;
  remoteIp: string;
  roomId: string | null;
  connected: boolean;
  latencyMs: number;
  connectedSeconds: number;
}

export interface ActiveMatchView {
  matchId: string;
  roomId: string;
  roomName: string;
  arenaId: ArenaId;
  fighters: [FighterId, FighterId];
  nicknames: [string, string];
  round: number;
  phase: MatchState['phase'];
  hp: [number, number];
  maxHp: [number, number];
  roundsWon: [number, number];
  spectatorCount: number;
}

export type SpectatorBroadcastFn = (roomId: string, matchId: string, state: MatchState) => void;

const RECONNECT_GRACE_MS = 15_000;
const IDLE_PLAYER_TIMEOUT_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_TOKENS = 180; // msgs/sec burst allowance
const SNAPSHOT_EVERY_N_TICKS = 2;  // 30Hz snapshots over 60Hz authoritative sim

export class RoomManager {
  public readonly config: ServerConfig;
  private readonly logger: ServerLogger;
  private readonly metrics: MetricsTracker;
  private readonly replayStore: ReplayStore;
  private players = new Map<string, ConnectedPlayer>();
  private tokenToPlayerId = new Map<string, string>();
  private wsToPlayerId = new Map<WebSocket, string>();
  private rooms = new Map<string, ManagedRoom>();
  private spectatorCounts = new Map<string, number>();
  private spectatorListener: SpectatorBroadcastFn | null = null;
  private statusChangeListener: (() => void) | null = null;

  private simInterval: NodeJS.Timeout | null = null;
  private housekeepingInterval: NodeJS.Timeout | null = null;
  private roomCounter = 1;
  private matchCounter = 1;

  constructor(
    config: ServerConfig,
    logger: ServerLogger,
    metrics: MetricsTracker,
    replayStore: ReplayStore,
  ) {
    this.config = config;
    this.logger = logger;
    this.metrics = metrics;
    this.replayStore = replayStore;
  }

  public setSpectatorListener(fn: SpectatorBroadcastFn | null): void {
    this.spectatorListener = fn;
  }

  public setStatusChangeListener(fn: (() => void) | null): void {
    this.statusChangeListener = fn;
  }

  public setSpectatorCount(roomId: string, count: number): void {
    this.spectatorCounts.set(roomId, Math.max(0, count));
  }

  public start(): void {
    if (this.simInterval) return;
    const stepMs = 1000 / TICK_RATE;
    this.simInterval = setInterval(() => this.tickAllMatches(), stepMs);
    this.housekeepingInterval = setInterval(() => this.runHousekeeping(), 5000);
    this.housekeepingInterval.unref();
  }

  public stop(): void {
    if (this.simInterval) {
      clearInterval(this.simInterval);
      this.simInterval = null;
    }
    if (this.housekeepingInterval) {
      clearInterval(this.housekeepingInterval);
      this.housekeepingInterval = null;
    }
    // Gracefully finalize & close all player sockets
    for (const room of this.rooms.values()) {
      if (room.engine && room.status === 'in_match') {
        room.engine.forceEndMatch(null, 'admin_terminated');
        this.finalizeMatch(room);
      }
    }
    for (const pl of this.players.values()) {
      if (pl.disconnectTimer) clearTimeout(pl.disconnectTimer);
      try {
        pl.ws?.close(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    this.players.clear();
    this.rooms.clear();
  }

  public handleConnection(ws: WebSocket, remoteIp: string): void {
    ws.on('message', (rawBuf) => {
      const byteLen = Buffer.isBuffer(rawBuf) ? rawBuf.length : Buffer.byteLength(String(rawBuf));
      this.metrics.recordTraffic(byteLen);

      if (byteLen > MAX_WS_MESSAGE_BYTES) {
        this.sendToWs(ws, { type: 'error', code: 'MSG_TOO_LARGE', message: 'Message exceeds maximum size limit.' });
        ws.close(1009, 'Message too large');
        return;
      }

      const text = rawBuf.toString('utf8');
      const parsed = parseClientMessage(text);
      if (!parsed) {
        this.sendToWs(ws, { type: 'error', code: 'INVALID_MSG', message: 'Invalid message format.' });
        return;
      }

      const existingId = this.wsToPlayerId.get(ws);
      if (existingId) {
        const pl = this.players.get(existingId);
        if (pl && !this.consumeRateToken(pl)) {
          this.sendToWs(ws, { type: 'error', code: 'RATE_LIMIT', message: 'Rate limit exceeded.' });
          return;
        }
      }

      this.handleMessage(ws, remoteIp, parsed);
    });

    ws.on('close', () => {
      this.handleDisconnect(ws);
    });

    ws.on('error', () => {
      this.handleDisconnect(ws);
    });
  }

  private consumeRateToken(pl: ConnectedPlayer): boolean {
    const now = Date.now();
    const elapsedSec = (now - pl.lastTokenRefill) / 1000;
    if (elapsedSec > 0) {
      pl.rateTokens = Math.min(RATE_LIMIT_MAX_TOKENS, pl.rateTokens + elapsedSec * RATE_LIMIT_MAX_TOKENS);
      pl.lastTokenRefill = now;
    }
    if (pl.rateTokens < 1) return false;
    pl.rateTokens -= 1;
    pl.lastActivityAt = now;
    return true;
  }

  private handleMessage(ws: WebSocket, remoteIp: string, msg: ReturnType<typeof parseClientMessage>): void {
    if (!msg) return;

    if (msg.type === 'hello') {
      this.handleHello(ws, remoteIp, msg.nickname, msg.reconnectToken);
      return;
    }

    const playerId = this.wsToPlayerId.get(ws);
    if (!playerId) {
      this.sendToWs(ws, { type: 'error', code: 'NOT_REGISTERED', message: 'Send hello first.' });
      return;
    }
    const player = this.players.get(playerId);
    if (!player) return;

    switch (msg.type) {
      case 'ping':
        this.sendToWs(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
        break;
      case 'list_rooms':
        this.sendRoomListTo(player);
        break;
      case 'create_room':
        this.handleCreateRoom(player, msg.roomName, msg.arenaId, msg.fighterId);
        break;
      case 'join_room':
        this.handleJoinRoom(player, msg.roomId, msg.fighterId);
        break;
      case 'leave_room':
        this.handleLeaveRoom(player);
        break;
      case 'select_fighter':
        this.handleSelectFighter(player, msg.fighterId);
        break;
      case 'select_arena':
        this.handleSelectArena(player, msg.arenaId);
        break;
      case 'set_ready':
        this.handleSetReady(player, msg.ready);
        break;
      case 'input':
        this.handleCombatInput(player, msg.seq, msg.mask);
        break;
      case 'rematch':
        this.handleRematch(player);
        break;
    }
  }

  private handleHello(ws: WebSocket, remoteIp: string, requestedNickname: string, reconnectToken?: string): void {
    // Check reconnect token first
    if (reconnectToken) {
      const prevId = this.tokenToPlayerId.get(reconnectToken);
      const prevPlayer = prevId ? this.players.get(prevId) : undefined;
      if (prevPlayer) {
        if (prevPlayer.disconnectTimer) {
          clearTimeout(prevPlayer.disconnectTimer);
          prevPlayer.disconnectTimer = null;
        }
        if (prevPlayer.ws && prevPlayer.ws !== ws) {
          this.wsToPlayerId.delete(prevPlayer.ws);
          try {
            prevPlayer.ws.close(1000, 'Reconnected from new session');
          } catch {
            // ignore
          }
        }
        prevPlayer.ws = ws;
        prevPlayer.remoteIp = remoteIp;
        prevPlayer.lastActivityAt = Date.now();
        this.wsToPlayerId.set(ws, prevPlayer.playerId);

        this.sendWelcome(prevPlayer);
        if (prevPlayer.roomId) {
          const room = this.rooms.get(prevPlayer.roomId);
          if (room) {
            this.broadcastRoomUpdate(room);
            if (room.status === 'in_match' && room.engine) {
              const slot = this.getPlayerSlot(room, prevPlayer.playerId);
              if (slot !== null) {
                this.sendToPlayer(prevPlayer, {
                  type: 'match_start',
                  roomId: room.roomId,
                  matchId: room.matchId!,
                  yourSlot: slot,
                  state: room.engine.state,
                });
              }
            }
          }
        }
        this.logger.info('net', `Player reconnected: ${prevPlayer.nickname} (${prevPlayer.playerId})`);
        this.notifyStatusChange();
        return;
      }
    }

    if (!this.config.acceptingPlayers) {
      this.sendToWs(ws, {
        type: 'error',
        code: 'SERVER_PAUSED',
        message: 'Server is not currently accepting new players.',
      });
      ws.close(1008, 'Not accepting new players');
      return;
    }

    if (this.players.size >= this.config.maxPlayers) {
      this.sendToWs(ws, {
        type: 'error',
        code: 'SERVER_FULL',
        message: `Server full (${this.config.maxPlayers} max players).`,
      });
      ws.close(1008, 'Server full');
      return;
    }

    // Ensure unique nickname cleanly (auto-suffix if duplicate)
    const nickname = this.allocateUniqueNickname(requestedNickname);
    const playerId = `p_${randomBytes(4).toString('hex')}`;
    const token = randomBytes(16).toString('hex');

    const player: ConnectedPlayer = {
      playerId,
      nickname,
      reconnectToken: token,
      ws,
      remoteIp,
      roomId: null,
      connectedAt: Date.now(),
      lastActivityAt: Date.now(),
      disconnectTimer: null,
      rateTokens: RATE_LIMIT_MAX_TOKENS,
      lastTokenRefill: Date.now(),
      lastSeq: 0,
      latencyMs: 0,
    };

    this.players.set(playerId, player);
    this.tokenToPlayerId.set(token, playerId);
    this.wsToPlayerId.set(ws, playerId);

    this.sendWelcome(player);
    this.broadcastRoomList();
    this.logger.info('net', `Player joined: ${nickname} (${playerId}) from ${remoteIp}`);
    this.notifyStatusChange();
  }

  private allocateUniqueNickname(base: string): string {
    const taken = new Set(Array.from(this.players.values()).map((p) => p.nickname.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; i < 99; i++) {
      const cand = `${base.slice(0, 17)}_${i}`;
      if (!taken.has(cand.toLowerCase())) return cand;
    }
    return `${base.slice(0, 14)}_${randomBytes(2).toString('hex')}`;
  }

  private sendWelcome(player: ConnectedPlayer): void {
    this.sendToPlayer(player, {
      type: 'welcome',
      playerId: player.playerId,
      nickname: player.nickname,
      reconnectToken: player.reconnectToken,
      serverVersion: this.config.version,
      spectatorNotice: true,
      maxPlayers: this.config.maxPlayers,
      maxRooms: this.config.maxRooms,
    });
  }

  private handleCreateRoom(
    player: ConnectedPlayer,
    roomName: string,
    arenaId: ArenaId,
    fighterId: FighterId,
  ): void {
    if (player.roomId) {
      this.handleLeaveRoom(player);
    }
    if (this.rooms.size >= this.config.maxRooms) {
      this.sendToPlayer(player, {
        type: 'error',
        code: 'MAX_ROOMS',
        message: `Maximum active rooms (${this.config.maxRooms}) reached.`,
      });
      return;
    }

    // Handle duplicate room names gracefully
    let finalName = roomName;
    const existingNames = new Set(Array.from(this.rooms.values()).map((r) => r.roomName.toLowerCase()));
    if (existingNames.has(finalName.toLowerCase())) {
      finalName = `${roomName.slice(0, 23)} #${this.roomCounter}`;
    }

    const roomId = `room-${String(this.roomCounter++).padStart(2, '0')}`;
    const room: ManagedRoom = {
      roomId,
      roomName: finalName,
      arenaId,
      status: 'waiting',
      players: [{ playerId: player.playerId, nickname: player.nickname, fighterId, ready: false }, null],
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      engine: null,
      recorder: null,
      matchId: null,
      currentInputs: [createEmptyInput(), createEmptyInput()],
      tickAccumulator: 0,
    };

    this.rooms.set(roomId, room);
    player.roomId = roomId;
    this.broadcastRoomUpdate(room);
    this.broadcastRoomList();
    this.logger.info('room', `Created ${roomId} "${finalName}" by ${player.nickname}`);
    this.notifyStatusChange();
  }

  private handleJoinRoom(player: ConnectedPlayer, roomId: string, fighterId: FighterId): void {
    const room = this.rooms.get(roomId);
    if (!room) {
      this.sendToPlayer(player, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Room not found.' });
      return;
    }
    if (room.status !== 'waiting') {
      this.sendToPlayer(player, { type: 'error', code: 'ROOM_IN_MATCH', message: 'Match already in progress.' });
      return;
    }
    if (room.players[0] && room.players[1]) {
      this.sendToPlayer(player, { type: 'error', code: 'ROOM_FULL', message: 'Room is full.' });
      return;
    }

    if (player.roomId && player.roomId !== roomId) {
      this.handleLeaveRoom(player);
    }

    const openSlot: 0 | 1 = room.players[0] === null ? 0 : 1;
    room.players[openSlot] = {
      playerId: player.playerId,
      nickname: player.nickname,
      fighterId,
      ready: false,
    };
    room.lastActivityAt = Date.now();
    player.roomId = roomId;

    this.broadcastRoomUpdate(room);
    this.broadcastRoomList();
    this.logger.info('room', `${player.nickname} joined ${roomId} as P${openSlot + 1}`);
    this.notifyStatusChange();
  }

  private handleLeaveRoom(player: ConnectedPlayer): void {
    if (!player.roomId) return;
    const room = this.rooms.get(player.roomId);
    player.roomId = null;
    if (!room) return;

    const slot = this.getPlayerSlot(room, player.playerId);
    if (slot === null) return;

    if (room.status === 'in_match' && room.engine) {
      const winner: 0 | 1 = slot === 0 ? 1 : 0;
      room.engine.forceEndMatch(winner, 'forfeit');
      this.finalizeMatch(room);
    }

    room.players[slot] = null;
    // Reset remaining player's ready state
    const otherSlot: 0 | 1 = slot === 0 ? 1 : 0;
    if (room.players[otherSlot]) {
      room.players[otherSlot]!.ready = false;
      room.status = 'waiting';
      // Promote P2 to P1 if P1 left
      if (slot === 0) {
        room.players[0] = room.players[1];
        room.players[1] = null;
      }
      this.broadcastRoomUpdate(room);
    } else {
      this.rooms.delete(room.roomId);
      this.spectatorCounts.delete(room.roomId);
    }

    this.broadcastRoomList();
    this.notifyStatusChange();
  }

  private handleSelectFighter(player: ConnectedPlayer, fighterId: FighterId): void {
    if (!player.roomId) return;
    const room = this.rooms.get(player.roomId);
    if (!room || room.status === 'in_match') return;
    const slot = this.getPlayerSlot(room, player.playerId);
    if (slot === null || !room.players[slot]) return;
    room.players[slot]!.fighterId = fighterId;
    room.players[slot]!.ready = false;
    room.lastActivityAt = Date.now();
    this.broadcastRoomUpdate(room);
  }

  private handleSelectArena(player: ConnectedPlayer, arenaId: ArenaId): void {
    if (!player.roomId) return;
    const room = this.rooms.get(player.roomId);
    if (!room || room.status === 'in_match') return;
    const slot = this.getPlayerSlot(room, player.playerId);
    if (slot !== 0) return; // Room host (P1) chooses arena
    room.arenaId = arenaId;
    room.lastActivityAt = Date.now();
    this.broadcastRoomUpdate(room);
    this.broadcastRoomList();
  }

  private handleSetReady(player: ConnectedPlayer, ready: boolean): void {
    if (!player.roomId) return;
    const room = this.rooms.get(player.roomId);
    if (!room || room.status === 'in_match') return;
    const slot = this.getPlayerSlot(room, player.playerId);
    if (slot === null || !room.players[slot]) return;
    room.players[slot]!.ready = ready;
    room.lastActivityAt = Date.now();
    this.broadcastRoomUpdate(room);

    if (room.players[0]?.ready && room.players[1]?.ready) {
      this.startRoomMatch(room);
    }
  }

  private handleRematch(player: ConnectedPlayer): void {
    if (!player.roomId) return;
    const room = this.rooms.get(player.roomId);
    if (!room || room.status !== 'finished') return;
    room.status = 'waiting';
    if (room.players[0]) room.players[0].ready = false;
    if (room.players[1]) room.players[1].ready = false;
    this.broadcastRoomUpdate(room);
    this.broadcastRoomList();
  }

  private startRoomMatch(room: ManagedRoom): void {
    const p0 = room.players[0];
    const p1 = room.players[1];
    if (!p0 || !p1) return;

    const matchId = `m_${Date.now().toString(36)}_${this.matchCounter++}`;
    const seed = randomBytes(4).readUInt32BE(0);
    const matchConfig = {
      matchId,
      seed,
      arenaId: room.arenaId,
      fighters: [p0.fighterId, p1.fighterId] as [FighterId, FighterId],
      nicknames: [p0.nickname, p1.nickname] as [string, string],
      roundTimeSeconds: 60,
      roundsToWin: 2,
    };

    room.matchId = matchId;
    room.status = 'in_match';
    room.engine = new CombatEngine(matchConfig);
    room.recorder = this.config.recordingEnabled ? new ReplayRecorder(matchConfig) : null;
    room.currentInputs = [createEmptyInput(), createEmptyInput()];
    room.tickAccumulator = 0;

    for (const slot of [0, 1] as const) {
      const pl = this.players.get(room.players[slot]!.playerId);
      if (pl) {
        this.sendToPlayer(pl, {
          type: 'match_start',
          roomId: room.roomId,
          matchId,
          yourSlot: slot,
          state: room.engine.state,
        });
      }
    }

    this.broadcastRoomList();
    this.logger.info('match', `Started ${matchId} in ${room.roomId}: ${p0.nickname} (${p0.fighterId}) vs ${p1.nickname} (${p1.fighterId})`);
    this.notifyStatusChange();
  }

  private handleCombatInput(player: ConnectedPlayer, seq: number, mask: number): void {
    if (!player.roomId) return;
    const room = this.rooms.get(player.roomId);
    if (!room || room.status !== 'in_match' || !room.engine) return;
    const slot = this.getPlayerSlot(room, player.playerId);
    if (slot === null) return;
    if (seq < player.lastSeq) return; // Ignore out-of-order old input
    player.lastSeq = seq;
    room.currentInputs[slot] = decodeInputMask(mask);
    room.lastActivityAt = Date.now();
  }

  private tickAllMatches(): void {
    const activeRooms: ManagedRoom[] = [];
    for (const room of this.rooms.values()) {
      if (room.status === 'in_match' && room.engine) {
        activeRooms.push(room);
      }
    }
    if (activeRooms.length === 0) return;

    const t0 = performance.now();
    for (const room of activeRooms) {
      const engine = room.engine!;
      const events = engine.step(room.currentInputs[0], room.currentInputs[1]);
      if (room.recorder) {
        room.recorder.recordTick(engine.state.tick, room.currentInputs[0], room.currentInputs[1], engine, events);
      }

      if (engine.state.phase === 'match_end') {
        this.finalizeMatch(room);
        continue;
      }

      if (engine.state.tick % SNAPSHOT_EVERY_N_TICKS === 0 || events.length > 0) {
        this.broadcastMatchState(room);
      }
    }
    this.metrics.recordTickDuration(performance.now() - t0);
  }

  private broadcastMatchState(room: ManagedRoom): void {
    if (!room.engine || !room.matchId) return;
    const state = room.engine.state;
    const payload = JSON.stringify({
      type: 'match_state',
      roomId: room.roomId,
      state,
    } satisfies ServerToClientMessage);
    const bytes = Buffer.byteLength(payload);

    for (const slot of [0, 1] as const) {
      const pid = room.players[slot]?.playerId;
      if (!pid) continue;
      const pl = this.players.get(pid);
      if (pl?.ws && pl.ws.readyState === 1) {
        pl.ws.send(payload);
        this.metrics.recordTraffic(bytes);
      }
    }

    if (this.spectatorListener) {
      this.spectatorListener(room.roomId, room.matchId, state);
    }
  }

  private finalizeMatch(room: ManagedRoom): void {
    if (!room.engine) return;
    const finalState = room.engine.state;
    room.status = 'finished';
    if (room.players[0]) room.players[0].ready = false;
    if (room.players[1]) room.players[1].ready = false;

    if (room.recorder) {
      const replay = room.recorder.finalize(room.engine);
      this.replayStore.saveReplay(replay);
      room.recorder = null;
    }

    for (const slot of [0, 1] as const) {
      const pid = room.players[slot]?.playerId;
      if (!pid) continue;
      const pl = this.players.get(pid);
      if (pl) {
        this.sendToPlayer(pl, { type: 'match_end', roomId: room.roomId, state: finalState });
      }
    }

    if (this.spectatorListener && room.matchId) {
      this.spectatorListener(room.roomId, room.matchId, finalState);
    }

    this.metrics.completedMatches += 1;
    this.logger.info(
      'match',
      `Finished ${room.matchId} in ${room.roomId}: winner=${finalState.winnerSlot === null ? 'DRAW' : finalState.fighters[finalState.winnerSlot].nickname} (${finalState.endReason})`,
    );
    this.broadcastRoomList();
    this.notifyStatusChange();
  }

  private handleDisconnect(ws: WebSocket): void {
    const playerId = this.wsToPlayerId.get(ws);
    if (!playerId) return;
    this.wsToPlayerId.delete(ws);
    const player = this.players.get(playerId);
    if (!player) return;

    player.ws = null;
    this.metrics.droppedConnections += 1;
    this.logger.info('net', `Player disconnected: ${player.nickname} (grace ${RECONNECT_GRACE_MS / 1000}s)`);

    // Allow brief reconnect window if inside a room/match
    player.disconnectTimer = setTimeout(() => {
      if (player.ws !== null) return;
      if (player.roomId) {
        const room = this.rooms.get(player.roomId);
        if (room && room.status === 'in_match' && room.engine) {
          const slot = this.getPlayerSlot(room, player.playerId);
          if (slot !== null) {
            room.engine.forceEndMatch(slot === 0 ? 1 : 0, 'disconnect');
            this.finalizeMatch(room);
          }
        }
        this.handleLeaveRoom(player);
      }
      this.tokenToPlayerId.delete(player.reconnectToken);
      this.players.delete(player.playerId);
      this.broadcastRoomList();
      this.notifyStatusChange();
    }, RECONNECT_GRACE_MS);

    if (player.roomId) {
      const room = this.rooms.get(player.roomId);
      if (room) this.broadcastRoomUpdate(room);
    }
    this.notifyStatusChange();
  }

  private runHousekeeping(): void {
    const now = Date.now();
    for (const pl of this.players.values()) {
      if (pl.ws && now - pl.lastActivityAt > IDLE_PLAYER_TIMEOUT_MS) {
        this.logger.warn('net', `Disconnecting idle player ${pl.nickname}`);
        pl.ws.close(1000, 'Idle timeout');
      }
    }
    for (const room of this.rooms.values()) {
      if (!room.players[0] && !room.players[1]) {
        this.rooms.delete(room.roomId);
      }
    }
  }

  // ---------- ADMIN MANAGEMENT OPERATIONS ----------
  public adminCloseRoom(roomId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    if (room.status === 'in_match' && room.engine) {
      room.engine.forceEndMatch(null, 'admin_terminated');
      this.finalizeMatch(room);
    }
    for (const slot of [0, 1] as const) {
      const pid = room.players[slot]?.playerId;
      if (!pid) continue;
      const pl = this.players.get(pid);
      if (pl) {
        pl.roomId = null;
        this.sendToPlayer(pl, {
          type: 'room_closed',
          roomId,
          reason: 'Room closed by server administrator.',
        });
      }
    }
    this.rooms.delete(roomId);
    this.spectatorCounts.delete(roomId);
    this.broadcastRoomList();
    this.logger.warn('admin', `Closed room ${roomId}`);
    this.notifyStatusChange();
    return true;
  }

  public adminTerminateMatch(matchId: string): boolean {
    for (const room of this.rooms.values()) {
      if (room.matchId === matchId && room.status === 'in_match' && room.engine) {
        room.engine.forceEndMatch(null, 'admin_terminated');
        this.finalizeMatch(room);
        this.logger.warn('admin', `Terminated match ${matchId}`);
        return true;
      }
    }
    return false;
  }

  public adminKickPlayer(playerId: string): boolean {
    const pl = this.players.get(playerId);
    if (!pl) return false;
    this.logger.warn('admin', `Kicking player ${pl.nickname} (${playerId})`);
    if (pl.disconnectTimer) clearTimeout(pl.disconnectTimer);
    if (pl.roomId) this.handleLeaveRoom(pl);
    if (pl.ws) {
      this.wsToPlayerId.delete(pl.ws);
      try {
        pl.ws.close(4001, 'Disconnected by server administrator');
      } catch {
        // ignore
      }
    }
    this.tokenToPlayerId.delete(pl.reconnectToken);
    this.players.delete(playerId);
    this.broadcastRoomList();
    this.notifyStatusChange();
    return true;
  }

  public getRoomMatchState(roomId: string): MatchState | null {
    const room = this.rooms.get(roomId);
    return room?.engine?.state ?? null;
  }

  public getRoomSummaries(): RoomSummary[] {
    return Array.from(this.rooms.values()).map((r) => this.toRoomSummary(r));
  }

  public getAdminPlayers(): AdminPlayerView[] {
    const now = Date.now();
    return Array.from(this.players.values()).map((p) => ({
      playerId: p.playerId,
      nickname: p.nickname,
      remoteIp: p.remoteIp,
      roomId: p.roomId,
      connected: p.ws !== null,
      latencyMs: p.latencyMs,
      connectedSeconds: Math.floor((now - p.connectedAt) / 1000),
    }));
  }

  public getActiveMatches(): ActiveMatchView[] {
    const out: ActiveMatchView[] = [];
    for (const r of this.rooms.values()) {
      if (r.status === 'in_match' && r.engine && r.matchId) {
        const st = r.engine.state;
        out.push({
          matchId: r.matchId,
          roomId: r.roomId,
          roomName: r.roomName,
          arenaId: r.arenaId,
          fighters: [st.fighters[0].id, st.fighters[1].id],
          nicknames: [st.fighters[0].nickname, st.fighters[1].nickname],
          round: st.round,
          phase: st.phase,
          hp: [st.fighters[0].hp, st.fighters[1].hp],
          maxHp: [st.fighters[0].maxHp, st.fighters[1].maxHp],
          roundsWon: [st.fighters[0].roundsWon, st.fighters[1].roundsWon],
          spectatorCount: this.spectatorCounts.get(r.roomId) ?? 0,
        });
      }
    }
    return out;
  }

  public getConnectedCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.ws) n += 1;
    return n;
  }

  private toRoomSummary(room: ManagedRoom): RoomSummary {
    const players: RoomPlayerInfo[] = [];
    for (const slot of [0, 1] as const) {
      const s = room.players[slot];
      if (!s) continue;
      const pl = this.players.get(s.playerId);
      players.push({
        playerId: s.playerId,
        slot,
        nickname: s.nickname,
        fighterId: s.fighterId,
        ready: s.ready,
        connected: Boolean(pl?.ws),
      });
    }
    return {
      roomId: room.roomId,
      roomName: room.roomName,
      arenaId: room.arenaId,
      status: room.status,
      players,
      spectatorCount: this.spectatorCounts.get(room.roomId) ?? 0,
      createdAt: room.createdAt,
      matchId: room.matchId,
    };
  }

  private getPlayerSlot(room: ManagedRoom, playerId: string): 0 | 1 | null {
    if (room.players[0]?.playerId === playerId) return 0;
    if (room.players[1]?.playerId === playerId) return 1;
    return null;
  }

  private broadcastRoomUpdate(room: ManagedRoom): void {
    const summary = this.toRoomSummary(room);
    for (const slot of [0, 1] as const) {
      const pid = room.players[slot]?.playerId;
      if (!pid) continue;
      const pl = this.players.get(pid);
      if (pl) {
        this.sendToPlayer(pl, { type: 'room_update', room: summary, yourSlot: slot });
      }
    }
  }

  private sendRoomListTo(player: ConnectedPlayer): void {
    this.sendToPlayer(player, {
      type: 'room_list',
      rooms: this.getRoomSummaries(),
      onlinePlayers: this.getConnectedCount(),
    });
  }

  private broadcastRoomList(): void {
    const msg: ServerToClientMessage = {
      type: 'room_list',
      rooms: this.getRoomSummaries(),
      onlinePlayers: this.getConnectedCount(),
    };
    const payload = JSON.stringify(msg);
    for (const pl of this.players.values()) {
      if (pl.ws && pl.ws.readyState === 1) {
        pl.ws.send(payload);
      }
    }
  }

  private sendToPlayer(player: ConnectedPlayer, msg: ServerToClientMessage): void {
    if (player.ws && player.ws.readyState === 1) {
      this.sendToWs(player.ws, msg);
    }
  }

  private sendToWs(ws: WebSocket, msg: ServerToClientMessage): void {
    if (ws.readyState !== 1) return;
    const payload = JSON.stringify(msg);
    this.metrics.recordTraffic(Buffer.byteLength(payload));
    ws.send(payload);
  }

  private notifyStatusChange(): void {
    if (this.statusChangeListener) this.statusChangeListener();
  }
}
