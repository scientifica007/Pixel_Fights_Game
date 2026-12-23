import { isValidArenaId } from '../arenas/arenas.js';
import { isValidFighterId } from '../characters/roster.js';
import { VALID_INPUT_MASK } from '../combat-engine/input-mask.js';
import type { ArenaId, FighterId, MatchState } from '../types/index.js';

export const MAX_WS_MESSAGE_BYTES = 8 * 1024;
export const MAX_NICKNAME_LENGTH = 20;
export const MAX_ROOM_NAME_LENGTH = 28;

export interface RoomPlayerInfo {
  playerId: string;
  slot: 0 | 1;
  nickname: string;
  fighterId: FighterId;
  ready: boolean;
  connected: boolean;
}

export interface RoomSummary {
  roomId: string;
  roomName: string;
  arenaId: ArenaId;
  status: 'waiting' | 'in_match' | 'finished';
  players: RoomPlayerInfo[];
  spectatorCount: number;
  createdAt: number;
  matchId: string | null;
}

export type ClientToServerMessage =
  | { type: 'hello'; nickname: string; reconnectToken?: string }
  | { type: 'list_rooms' }
  | { type: 'create_room'; roomName: string; arenaId: ArenaId; fighterId: FighterId }
  | { type: 'join_room'; roomId: string; fighterId: FighterId }
  | { type: 'leave_room' }
  | { type: 'select_fighter'; fighterId: FighterId }
  | { type: 'select_arena'; arenaId: ArenaId }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'input'; seq: number; mask: number }
  | { type: 'rematch' }
  | { type: 'ping'; clientTime: number };

export type ServerToClientMessage =
  | {
      type: 'welcome';
      playerId: string;
      nickname: string;
      reconnectToken: string;
      serverVersion: string;
      spectatorNotice: boolean;
      maxPlayers: number;
      maxRooms: number;
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'room_list'; rooms: RoomSummary[]; onlinePlayers: number }
  | { type: 'room_update'; room: RoomSummary; yourSlot: 0 | 1 | null }
  | { type: 'room_closed'; roomId: string; reason: string }
  | { type: 'match_start'; roomId: string; matchId: string; yourSlot: 0 | 1; state: MatchState }
  | { type: 'match_state'; roomId: string; state: MatchState; ackSeq?: number }
  | { type: 'match_end'; roomId: string; state: MatchState }
  | { type: 'pong'; clientTime: number; serverTime: number };

/**
 * Strip HTML/script characters and normalize whitespace for safe display names
 * supporting English, Arabic, French, digits, spaces, hyphens, and underscores.
 */
export function sanitizeDisplayText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  // Remove control chars, HTML angle brackets, quotes, backslashes, and script tags
  const stripped = raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>"'`\\/&;]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.slice(0, maxLen);
}

export function sanitizeNickname(raw: unknown): string {
  const clean = sanitizeDisplayText(raw, MAX_NICKNAME_LENGTH);
  if (clean.length < 2) return '';
  return clean;
}

export function sanitizeRoomName(raw: unknown): string {
  const clean = sanitizeDisplayText(raw, MAX_ROOM_NAME_LENGTH);
  if (clean.length < 2) return '';
  return clean;
}

export function parseClientMessage(raw: string): ClientToServerMessage | null {
  if (raw.length > MAX_WS_MESSAGE_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const msg = parsed as Record<string, unknown>;
  if (typeof msg.type !== 'string') return null;

  switch (msg.type) {
    case 'hello': {
      const nickname = sanitizeNickname(msg.nickname);
      if (!nickname) return null;
      const reconnectToken =
        typeof msg.reconnectToken === 'string' && msg.reconnectToken.length <= 64
          ? msg.reconnectToken
          : undefined;
      return { type: 'hello', nickname, reconnectToken };
    }
    case 'list_rooms':
      return { type: 'list_rooms' };
    case 'create_room': {
      const roomName = sanitizeRoomName(msg.roomName);
      if (!roomName) return null;
      const arenaId = typeof msg.arenaId === 'string' && isValidArenaId(msg.arenaId) ? msg.arenaId : 'neon_city';
      const fighterId =
        typeof msg.fighterId === 'string' && isValidFighterId(msg.fighterId) ? msg.fighterId : 'atlas';
      return { type: 'create_room', roomName, arenaId, fighterId };
    }
    case 'join_room': {
      if (typeof msg.roomId !== 'string' || !/^[a-zA-Z0-9_-]{3,24}$/.test(msg.roomId)) return null;
      const fighterId =
        typeof msg.fighterId === 'string' && isValidFighterId(msg.fighterId) ? msg.fighterId : 'kage';
      return { type: 'join_room', roomId: msg.roomId, fighterId };
    }
    case 'leave_room':
      return { type: 'leave_room' };
    case 'select_fighter': {
      if (typeof msg.fighterId !== 'string' || !isValidFighterId(msg.fighterId)) return null;
      return { type: 'select_fighter', fighterId: msg.fighterId };
    }
    case 'select_arena': {
      if (typeof msg.arenaId !== 'string' || !isValidArenaId(msg.arenaId)) return null;
      return { type: 'select_arena', arenaId: msg.arenaId };
    }
    case 'set_ready': {
      if (typeof msg.ready !== 'boolean') return null;
      return { type: 'set_ready', ready: msg.ready };
    }
    case 'input': {
      if (typeof msg.seq !== 'number' || !Number.isFinite(msg.seq) || msg.seq < 0) return null;
      if (typeof msg.mask !== 'number' || !Number.isInteger(msg.mask)) return null;
      return { type: 'input', seq: Math.floor(msg.seq), mask: msg.mask & VALID_INPUT_MASK };
    }
    case 'rematch':
      return { type: 'rematch' };
    case 'ping': {
      if (typeof msg.clientTime !== 'number' || !Number.isFinite(msg.clientTime)) return null;
      return { type: 'ping', clientTime: msg.clientTime };
    }
    default:
      return null;
  }
}
