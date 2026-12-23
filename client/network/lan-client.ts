import { encodeInputMask } from '@shared/combat-engine/input-mask.js';
import type {
  ClientToServerMessage,
  RoomSummary,
  ServerToClientMessage,
} from '@shared/protocol/messages.js';
import type { ArenaId, FighterId, InputState, MatchState } from '@shared/types/index.js';

export interface LanClientCallbacks {
  onStatusChange: (status: 'disconnected' | 'connecting' | 'connected') => void;
  onWelcome: (info: Extract<ServerToClientMessage, { type: 'welcome' }>) => void;
  onRoomList: (rooms: RoomSummary[], onlinePlayers: number) => void;
  onRoomUpdate: (room: RoomSummary, yourSlot: 0 | 1 | null) => void;
  onRoomClosed: (roomId: string, reason: string) => void;
  onMatchStart: (roomId: string, matchId: string, yourSlot: 0 | 1, state: MatchState) => void;
  onMatchState: (state: MatchState) => void;
  onMatchEnd: (state: MatchState) => void;
  onError: (code: string, message: string) => void;
  onLatency: (rttMs: number) => void;
}

/**
 * LAN WebSocket client that derives its ws:// or wss:// endpoint directly
 * from window.location (never hardcodes localhost).
 */
export class LanClient {
  private ws: WebSocket | null = null;
  private cb: LanClientCallbacks;
  private seq = 0;
  private lastSentMask = -1;
  private pingTimer: number | null = null;
  private reconnectToken: string | undefined;
  private nickname = '';
  public playerId = '';
  public lastRttMs = 0;
  public maxRttMs = 0;
  public latencySamples: number[] = [];
  public syncCorrections = 0;
  private lastServerTick = 0;

  constructor(callbacks: LanClientCallbacks) {
    this.cb = callbacks;
    if (typeof sessionStorage !== 'undefined') {
      this.reconnectToken = sessionStorage.getItem('pf_reconnect_token') ?? undefined;
    }
  }

  public static buildWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  public connect(nickname: string): void {
    this.disconnect();
    this.nickname = nickname;
    this.cb.onStatusChange('connecting');

    const url = LanClient.buildWsUrl();
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.cb.onStatusChange('connected');
      this.send({ type: 'hello', nickname: this.nickname, reconnectToken: this.reconnectToken });
      this.startPingLoop();
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(ev.data) as ServerToClientMessage;
      } catch {
        return;
      }
      this.handleMessage(msg);
    };

    ws.onclose = () => {
      this.stopPingLoop();
      this.cb.onStatusChange('disconnected');
    };

    ws.onerror = () => {
      this.cb.onError('WS_ERROR', 'Unable to reach local LAN game server.');
    };
  }

  public disconnect(): void {
    this.stopPingLoop();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.lastSentMask = -1;
    this.lastServerTick = 0;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public listRooms(): void {
    this.send({ type: 'list_rooms' });
  }

  public createRoom(roomName: string, arenaId: ArenaId, fighterId: FighterId): void {
    this.send({ type: 'create_room', roomName, arenaId, fighterId });
  }

  public joinRoom(roomId: string, fighterId: FighterId): void {
    this.send({ type: 'join_room', roomId, fighterId });
  }

  public leaveRoom(): void {
    this.send({ type: 'leave_room' });
  }

  public selectFighter(fighterId: FighterId): void {
    this.send({ type: 'select_fighter', fighterId });
  }

  public selectArena(arenaId: ArenaId): void {
    this.send({ type: 'select_arena', arenaId });
  }

  public setReady(ready: boolean): void {
    this.send({ type: 'set_ready', ready });
  }

  public requestRematch(): void {
    this.send({ type: 'rematch' });
  }

  public sendInput(input: InputState, force = false): void {
    const mask = encodeInputMask(input);
    if (!force && mask === this.lastSentMask) return;
    this.lastSentMask = mask;
    this.seq += 1;
    this.send({ type: 'input', seq: this.seq, mask });
  }

  public getAverageLatency(): number {
    if (this.latencySamples.length === 0) return 0;
    const sum = this.latencySamples.reduce((a, b) => a + b, 0);
    return Math.round(sum / this.latencySamples.length);
  }

  private send(msg: ClientToServerMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private handleMessage(msg: ServerToClientMessage): void {
    switch (msg.type) {
      case 'welcome':
        this.playerId = msg.playerId;
        this.reconnectToken = msg.reconnectToken;
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('pf_reconnect_token', msg.reconnectToken);
        }
        this.cb.onWelcome(msg);
        break;
      case 'room_list':
        this.cb.onRoomList(msg.rooms, msg.onlinePlayers);
        break;
      case 'room_update':
        this.cb.onRoomUpdate(msg.room, msg.yourSlot);
        break;
      case 'room_closed':
        this.cb.onRoomClosed(msg.roomId, msg.reason);
        break;
      case 'match_start':
        this.lastSentMask = -1;
        this.lastServerTick = msg.state.tick;
        this.cb.onMatchStart(msg.roomId, msg.matchId, msg.yourSlot, msg.state);
        break;
      case 'match_state':
        if (this.lastServerTick > 0 && msg.state.tick - this.lastServerTick > 6) {
          this.syncCorrections += 1;
        }
        this.lastServerTick = msg.state.tick;
        this.cb.onMatchState(msg.state);
        break;
      case 'match_end':
        this.cb.onMatchEnd(msg.state);
        break;
      case 'error':
        this.cb.onError(msg.code, msg.message);
        break;
      case 'pong': {
        const rtt = Math.max(0, Math.round(performance.now() - msg.clientTime));
        this.lastRttMs = rtt;
        this.maxRttMs = Math.max(this.maxRttMs, rtt);
        this.latencySamples.push(rtt);
        if (this.latencySamples.length > 30) this.latencySamples.shift();
        this.cb.onLatency(rtt);
        break;
      }
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', clientTime: performance.now() });
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
