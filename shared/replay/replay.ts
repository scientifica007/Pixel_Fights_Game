import { isValidArenaId } from '../arenas/arenas.js';
import { isValidFighterId } from '../characters/roster.js';
import { CombatEngine } from '../combat-engine/engine.js';
import { decodeInputMask, encodeInputMask } from '../combat-engine/input-mask.js';
import {
  ENGINE_VERSION,
  REPLAY_FORMAT_VERSION,
  createEmptyInput,
  type CombatEvent,
  type InputState,
  type MatchConfig,
  type MatchState,
  type ReplayCheckpoint,
  type ReplayData,
  type ReplayInputFrame,
} from '../types/index.js';

const CHECKPOINT_INTERVAL_TICKS = 60;

export class ReplayRecorder {
  private readonly config: MatchConfig;
  private inputs: ReplayInputFrame[] = [];
  private checkpoints: ReplayCheckpoint[] = [];
  private events: CombatEvent[] = [];
  private lastMasks: [number, number] = [0, 0];

  constructor(config: MatchConfig) {
    this.config = {
      ...config,
      fighters: [...config.fighters] as [typeof config.fighters[0], typeof config.fighters[1]],
      nicknames: [...config.nicknames] as [string, string],
    };
  }

  /** Record delta-compressed inputs (only stores frames where an input changes). */
  public recordTick(
    tick: number,
    input0: InputState,
    input1: InputState,
    engine: CombatEngine,
    tickEvents: CombatEvent[],
  ): void {
    const m0 = encodeInputMask(input0);
    const m1 = encodeInputMask(input1);
    if (m0 !== this.lastMasks[0]) {
      this.inputs.push({ tick, slot: 0, mask: m0 });
      this.lastMasks[0] = m0;
    }
    if (m1 !== this.lastMasks[1]) {
      this.inputs.push({ tick, slot: 1, mask: m1 });
      this.lastMasks[1] = m1;
    }

    if (tickEvents.length > 0) {
      for (const ev of tickEvents) {
        this.events.push({ ...ev });
      }
    }

    if (tick % CHECKPOINT_INTERVAL_TICKS === 0) {
      this.checkpoints.push({
        tick,
        round: engine.state.round,
        phase: engine.state.phase,
        hp: [engine.state.fighters[0].hp, engine.state.fighters[1].hp],
        x: [Math.round(engine.state.fighters[0].x), Math.round(engine.state.fighters[1].x)],
        hash: engine.computeStateHash(),
      });
    }
  }

  public finalize(engine: CombatEngine): ReplayData {
    // Final checkpoint
    this.checkpoints.push({
      tick: engine.state.tick,
      round: engine.state.round,
      phase: engine.state.phase,
      hp: [engine.state.fighters[0].hp, engine.state.fighters[1].hp],
      x: [Math.round(engine.state.fighters[0].x), Math.round(engine.state.fighters[1].x)],
      hash: engine.computeStateHash(),
    });

    return {
      formatVersion: REPLAY_FORMAT_VERSION,
      engineVersion: ENGINE_VERSION,
      recordedAt: new Date().toISOString(),
      matchId: this.config.matchId,
      config: this.config,
      durationTicks: engine.state.tick,
      inputs: this.inputs,
      checkpoints: this.checkpoints,
      events: this.events,
      roundResults: engine.state.roundResults.map((r) => ({ ...r })),
      winnerSlot: engine.state.winnerSlot,
      endReason: engine.state.endReason,
    };
  }
}

export function validateReplayData(raw: unknown): { valid: boolean; error?: string; data?: ReplayData } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Replay payload is not an object' };
  }
  const obj = raw as Partial<ReplayData>;
  if (typeof obj.formatVersion !== 'string') return { valid: false, error: 'Missing formatVersion' };
  if (typeof obj.engineVersion !== 'string') return { valid: false, error: 'Missing engineVersion' };
  if (!obj.config || typeof obj.config !== 'object') return { valid: false, error: 'Missing config' };
  if (!Array.isArray(obj.config.fighters) || obj.config.fighters.length !== 2) {
    return { valid: false, error: 'Invalid fighters tuple' };
  }
  if (!isValidFighterId(obj.config.fighters[0]) || !isValidFighterId(obj.config.fighters[1])) {
    return { valid: false, error: 'Unknown fighter id in replay' };
  }
  if (!isValidArenaId(obj.config.arenaId)) {
    return { valid: false, error: 'Unknown arena id in replay' };
  }
  if (!Array.isArray(obj.inputs) || !Array.isArray(obj.checkpoints)) {
    return { valid: false, error: 'Missing inputs or checkpoints array' };
  }
  if (typeof obj.durationTicks !== 'number' || obj.durationTicks < 0 || obj.durationTicks > 60 * 60 * 30) {
    return { valid: false, error: 'Invalid durationTicks' };
  }
  for (const frame of obj.inputs) {
    if (
      !frame ||
      typeof frame.tick !== 'number' ||
      (frame.slot !== 0 && frame.slot !== 1) ||
      typeof frame.mask !== 'number'
    ) {
      return { valid: false, error: 'Corrupted input frame entry' };
    }
  }
  return { valid: true, data: obj as ReplayData };
}

export class ReplayPlayer {
  public readonly replay: ReplayData;
  public engine: CombatEngine;
  private inputCursor = 0;
  private currentMasks: [number, number] = [0, 0];
  public paused = false;
  public speed = 1;
  public versionWarning: string | null = null;

  constructor(replay: ReplayData) {
    this.replay = replay;
    if (replay.engineVersion !== ENGINE_VERSION) {
      this.versionWarning = `Replay recorded on engine v${replay.engineVersion}; current engine is v${ENGINE_VERSION}.`;
    }
    this.engine = new CombatEngine(replay.config);
  }

  public restart(): void {
    this.engine = new CombatEngine(this.replay.config);
    this.inputCursor = 0;
    this.currentMasks = [0, 0];
    this.paused = false;
  }

  public isFinished(): boolean {
    return this.engine.state.tick >= this.replay.durationTicks || this.engine.state.phase === 'match_end';
  }

  public stepOneTick(): MatchState {
    if (this.isFinished()) return this.engine.state;
    const nextTick = this.engine.state.tick + 1;
    while (
      this.inputCursor < this.replay.inputs.length &&
      this.replay.inputs[this.inputCursor].tick <= nextTick
    ) {
      const ev = this.replay.inputs[this.inputCursor];
      this.currentMasks[ev.slot] = ev.mask;
      this.inputCursor += 1;
    }

    const i0 = this.currentMasks[0] ? decodeInputMask(this.currentMasks[0]) : createEmptyInput();
    const i1 = this.currentMasks[1] ? decodeInputMask(this.currentMasks[1]) : createEmptyInput();
    this.engine.step(i0, i1);
    if (
      this.engine.state.tick === this.replay.durationTicks &&
      this.engine.state.phase !== 'match_end' &&
      (this.replay.endReason === 'forfeit' ||
        this.replay.endReason === 'disconnect' ||
        this.replay.endReason === 'admin_terminated')
    ) {
      this.engine.forceEndMatch(this.replay.winnerSlot, this.replay.endReason);
    }
    return this.engine.state;
  }

  public getProgress(): number {
    if (this.replay.durationTicks <= 0) return 1;
    return Math.min(1, this.engine.state.tick / this.replay.durationTicks);
  }
}

/**
 * Re-simulates an entire replay from tick 0 and checks every recorded checkpoint hash
 * and the final match winner to verify deterministic accuracy.
 */
export function verifyReplayDeterminism(replay: ReplayData): {
  deterministic: boolean;
  checkedCheckpoints: number;
  mismatches: number;
  winnerMatches: boolean;
} {
  const player = new ReplayPlayer(replay);
  const cpByTick = new Map<number, ReplayCheckpoint>();
  for (const cp of replay.checkpoints) {
    cpByTick.set(cp.tick, cp);
  }

  let checked = 0;
  let mismatches = 0;

  while (player.engine.state.tick < replay.durationTicks) {
    player.stepOneTick();
    const cp = cpByTick.get(player.engine.state.tick);
    if (cp) {
      checked += 1;
      if (player.engine.computeStateHash() !== cp.hash) {
        mismatches += 1;
      }
    }
  }

  // Handle matches ended externally (disconnect / forfeit / admin_terminated)
  const externalEnd =
    replay.endReason === 'forfeit' ||
    replay.endReason === 'disconnect' ||
    replay.endReason === 'admin_terminated';
  const winnerMatches = externalEnd ? true : player.engine.state.winnerSlot === replay.winnerSlot;

  return {
    deterministic: mismatches === 0 && winnerMatches,
    checkedCheckpoints: checked,
    mismatches,
    winnerMatches,
  };
}
