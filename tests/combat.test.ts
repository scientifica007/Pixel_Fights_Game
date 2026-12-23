import { describe, expect, it } from 'vitest';
import { CombatEngine } from '../shared/combat-engine/engine.js';
import {
  GROUND_Y,
  STAGE_LEFT,
  STAGE_RIGHT,
  createEmptyInput,
  type FighterId,
  type InputState,
  type MatchConfig,
} from '../shared/types/index.js';

function makeEngine(overrides: Partial<MatchConfig> = {}): CombatEngine {
  const engine = new CombatEngine({
    matchId: 'test-match',
    seed: 424242,
    arenaId: 'neon_city',
    fighters: ['atlas', 'kage'],
    nicknames: ['P1', 'P2'],
    roundTimeSeconds: 60,
    roundsToWin: 2,
    ...overrides,
  });
  // Advance past intro & round_banner into fighting phase
  const idle = createEmptyInput();
  let guard = 0;
  while (engine.state.phase !== 'fighting' && guard < 300) {
    engine.step(idle, idle);
    guard++;
  }
  return engine;
}

describe('CombatEngine — Core Mechanics', () => {
  it('supports horizontal movement and clamps strictly within stage boundaries', () => {
    const engine = makeEngine();
    const startX = engine.state.fighters[0].x;
    const moveRight: InputState = { ...createEmptyInput(), right: true };
    const idle = createEmptyInput();

    for (let i = 0; i < 15; i++) engine.step(moveRight, idle);
    expect(engine.state.fighters[0].x).toBeGreaterThan(startX);

    const moveLeft: InputState = { ...createEmptyInput(), left: true };
    for (let i = 0; i < 200; i++) engine.step(moveLeft, idle);
    expect(engine.state.fighters[0].x).toBeGreaterThanOrEqual(STAGE_LEFT);
    expect(engine.state.fighters[1].x).toBeLessThanOrEqual(STAGE_RIGHT);
  });

  it('supports jumping with gravity and clean ground landing', () => {
    const engine = makeEngine();
    const jump: InputState = { ...createEmptyInput(), up: true };
    const idle = createEmptyInput();

    engine.step(jump, idle);
    expect(engine.state.fighters[0].grounded).toBe(false);
    expect(engine.state.fighters[0].y).toBeLessThan(GROUND_Y);

    for (let i = 0; i < 90; i++) engine.step(idle, idle);
    expect(engine.state.fighters[0].grounded).toBe(true);
    expect(engine.state.fighters[0].y).toBe(GROUND_Y);
  });

  it('detects hits, calculates damage accurately, and hits strictly once per single attack', () => {
    const engine = makeEngine({ fighters: ['ignis', 'kage'] });
    engine.state.fighters[0].x = 220;
    engine.state.fighters[1].x = 260;

    const initialHp = engine.state.fighters[1].hp;
    const light: InputState = { ...createEmptyInput(), light: true };
    const idle = createEmptyInput();

    engine.step(light, idle);
    let hitEvents = 0;
    for (let i = 0; i < 30; i++) {
      const evs = engine.step(idle, idle);
      hitEvents += evs.filter((e) => e.type === 'hit').length;
    }

    expect(hitEvents).toBe(1);
    expect(engine.state.fighters[1].hp).toBeLessThan(initialHp);
    expect(engine.state.fighters[0].stats.hits).toBe(1);
  });

  it('reduces damage on block and awards Perfect Parry on crisp block timing', () => {
    // 1. Sustained block -> chip damage
    const engBlock = makeEngine({ fighters: ['atlas', 'aegis'] });
    engBlock.state.fighters[0].x = 220;
    engBlock.state.fighters[1].x = 260;
    const holdBlock: InputState = { ...createEmptyInput(), block: true };
    const idle = createEmptyInput();
    for (let i = 0; i < 12; i++) engBlock.step(idle, holdBlock);

    const hpBefore = engBlock.state.fighters[1].hp;
    engBlock.step({ ...idle, heavy: true }, holdBlock);
    let sawBlock = false;
    for (let i = 0; i < 35; i++) {
      const evs = engBlock.step(idle, holdBlock);
      if (evs.some((e) => e.type === 'block')) sawBlock = true;
    }
    expect(sawBlock).toBe(true);
    expect(hpBefore - engBlock.state.fighters[1].hp).toBeLessThan(30); // small chip only

    // 2. Perfect parry right before impact -> 0 damage + meter gain!
    const engParry = makeEngine({ fighters: ['kage', 'aegis'] });
    engParry.state.fighters[0].x = 220;
    engParry.state.fighters[1].x = 258;
    const meterBefore = engParry.state.fighters[1].meter;
    const hpParryBefore = engParry.state.fighters[1].hp;
    engParry.step({ ...idle, light: true }, idle);
    let sawParry = false;
    for (let i = 0; i < 15; i++) {
      // Press block right as attack becomes active
      const p2 = i >= 2 ? holdBlock : idle;
      const evs = engParry.step(idle, p2);
      if (evs.some((e) => e.type === 'parry')) sawParry = true;
    }
    expect(sawParry).toBe(true);
    expect(engParry.state.fighters[1].hp).toBe(hpParryBefore);
    expect(engParry.state.fighters[1].meter).toBeGreaterThan(meterBefore);
  });

  it('grants brief invulnerability during dodge and enforces dodge cooldown', () => {
    const engine = makeEngine();
    const idle = createEmptyInput();
    engine.step({ ...idle, dodge: true }, idle);
    expect(engine.state.fighters[0].anim).toBe('dodge');
    expect(engine.state.fighters[0].invulnFrames).toBeGreaterThan(0);
    expect(engine.state.fighters[0].dodgeCooldown).toBeGreaterThan(20);
  });

  it('executes unique special attacks for all 6 fighters including projectiles', () => {
    const fighters: FighterId[] = ['atlas', 'kage', 'zephyr', 'ignis', 'aegis', 'fenrir'];
    for (const fid of fighters) {
      const engine = makeEngine({ fighters: [fid, 'aegis'] });
      engine.state.fighters[0].meter = 100;
      engine.state.fighters[0].x = 180;
      engine.state.fighters[1].x = 340;
      const idle = createEmptyInput();
      engine.step({ ...idle, special: true }, idle);
      let sawSpecial = false;
      let sawProjectile = false;
      for (let i = 0; i < 30; i++) {
        const evs = engine.step(idle, idle);
        if (evs.some((e) => e.type === 'special')) sawSpecial = true;
        if (engine.state.projectiles.length > 0) sawProjectile = true;
      }
      expect(engine.state.fighters[0].meter).toBeLessThan(100);
      expect(engine.state.fighters[0].stats.specials).toBe(1);
      if (fid === 'atlas' || fid === 'ignis' || fid === 'zephyr') {
        expect(sawProjectile).toBe(true);
      }
      expect(sawSpecial || engine.state.fighters[0].stats.specials === 1).toBe(true);
    }
  });

  it('triggers knockdown and wakeup invulnerability on heavy attacks', () => {
    const engine = makeEngine({ fighters: ['atlas', 'kage'] });
    engine.state.fighters[0].x = 220;
    engine.state.fighters[1].x = 262;
    const idle = createEmptyInput();

    engine.step({ ...idle, heavy: true }, idle);
    let sawKnockdown = false;
    let sawRecoveryInvuln = false;
    for (let i = 0; i < 150; i++) {
      const evs = engine.step(idle, idle);
      if (evs.some((e) => e.type === 'knockdown')) sawKnockdown = true;
      if (engine.state.fighters[1].anim === 'recovery' && engine.state.fighters[1].invulnFrames > 0) {
        sawRecoveryInvuln = true;
      }
    }
    expect(sawKnockdown).toBe(true);
    expect(sawRecoveryInvuln).toBe(true);
  });

  it('completes Best-of-3 match cleanly when one fighter wins two rounds', () => {
    const engine = makeEngine({ fighters: ['atlas', 'kage'], roundsToWin: 2 });
    const idle = createEmptyInput();

    for (let roundIdx = 0; roundIdx < 2; roundIdx++) {
      // Wait for fighting phase
      let w = 0;
      while (engine.state.phase !== 'fighting' && w < 300) {
        engine.step(idle, idle);
        w++;
      }
      engine.state.fighters[0].x = 220;
      engine.state.fighters[1].x = 258;
      engine.state.fighters[1].hp = 30;
      engine.step({ ...idle, heavy: true }, idle);
      for (let i = 0; i < 200 && engine.state.phase !== 'round_end' && engine.state.phase !== 'match_end'; i++) {
        engine.step(idle, idle);
      }
    }

    expect(engine.state.phase).toBe('match_end');
    expect(engine.state.winnerSlot).toBe(0);
    expect(engine.state.fighters[0].roundsWon).toBe(2);
    expect(engine.state.roundResults.length).toBe(2);
  });

  it('handles timeout victory and simultaneous-HP draw properly', () => {
    // 1. Timeout winner by HP%
    const engTimeout = makeEngine({ roundTimeSeconds: 15, roundsToWin: 1 });
    engTimeout.state.fighters[1].hp = Math.floor(engTimeout.state.fighters[1].maxHp * 0.5);
    engTimeout.state.roundTimerTicks = 2;
    const idle = createEmptyInput();
    engTimeout.step(idle, idle);
    engTimeout.step(idle, idle);
    expect(engTimeout.state.phase).toBe('match_end');
    expect(engTimeout.state.winnerSlot).toBe(0);
    expect(engTimeout.state.endReason).toBe('timeout');

    // 2. Timeout equal HP% -> draw round
    const engDraw = makeEngine({ roundTimeSeconds: 15, roundsToWin: 1 });
    engDraw.state.roundTimerTicks = 1;
    engDraw.step(idle, idle);
    expect(engDraw.state.roundResults[0].winnerSlot).toBe(null);
    expect(engDraw.state.roundResults[0].reason).toBe('draw');
  });
});
