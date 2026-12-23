import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AIController } from '../shared/ai/ai-controller.js';
import {
  FIGHTER_IDS,
  FIGHTER_ROSTER,
  validateFighterConfig,
} from '../shared/characters/roster.js';
import { CombatEngine } from '../shared/combat-engine/engine.js';
import type { Difficulty, FighterAnimation } from '../shared/types/index.js';

describe('Character Roster & Animation Assets', () => {
  it('defines 6 distinct valid fighters with varied combat attributes', () => {
    expect(FIGHTER_IDS.length).toBe(6);

    const speeds = new Set<number>();
    const hps = new Set<number>();
    const specials = new Set<string>();

    for (const id of FIGHTER_IDS) {
      const cfg = FIGHTER_ROSTER[id];
      expect(validateFighterConfig(cfg)).toEqual([]);
      speeds.add(cfg.walkSpeed);
      hps.add(cfg.maxHp);
      specials.add(cfg.specialBehavior);
    }

    expect(speeds.size).toBe(6);
    expect(hps.size).toBe(6);
    expect(specials.size).toBe(6);
  });

  it('detects invalid fighter configurations accurately', () => {
    const broken = {
      ...FIGHTER_ROSTER.atlas,
      maxHp: 50,
      walkSpeed: -2,
      defenseMultiplier: 5.0,
    };
    const errors = validateFighterConfig(broken);
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });

  it('includes all 20 required animation states in baked sprite metadata', () => {
    const metaPath = resolve(process.cwd(), 'public/assets/sprites/sprites.json');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      frameWidth: number;
      frameHeight: number;
      animations: Record<FighterAnimation, { start: number; count: number }>;
    };

    const required: FighterAnimation[] = [
      'intro',
      'idle',
      'walk_forward',
      'walk_backward',
      'dash',
      'jump',
      'fall',
      'crouch',
      'light_attack',
      'heavy_attack',
      'kick',
      'special_attack',
      'block',
      'dodge',
      'hit_reaction',
      'knockback',
      'knockdown',
      'recovery',
      'victory',
      'defeat',
    ];
    for (const anim of required) {
      expect(meta.animations[anim]).toBeDefined();
      expect(meta.animations[anim].count).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('Local 4-Tier AI Controller', () => {
  it('completes matches across all 4 difficulty levels without infinite loops', () => {
    const levels: Difficulty[] = ['easy', 'normal', 'hard', 'expert'];

    for (let i = 0; i < levels.length; i++) {
      const diff = levels[i];
      const engine = new CombatEngine({
        matchId: `ai-test-${diff}`,
        seed: 1000 + i * 77,
        arenaId: 'desert_fortress',
        fighters: [FIGHTER_IDS[i], FIGHTER_IDS[(i + 1) % FIGHTER_IDS.length]],
        nicknames: ['AI-1', 'AI-2'],
        roundTimeSeconds: 45,
        roundsToWin: 2,
      });
      const ai0 = new AIController(0, diff, 100 + i);
      const ai1 = new AIController(1, diff, 200 + i);

      let ticks = 0;
      const maxTicks = 60 * 160;
      while (engine.state.phase !== 'match_end' && ticks < maxTicks) {
        const i0 = ai0.nextInput(engine.state);
        const i1 = ai1.nextInput(engine.state);
        engine.step(i0, i1);
        ticks++;
      }

      expect(engine.state.phase).toBe('match_end');
      expect(engine.state.fighters[0].stats.attacks + engine.state.fighters[1].stats.attacks).toBeGreaterThan(5);
    }
  });

  it('demonstrates defensive blocking and higher combat effectiveness on Expert vs Easy', () => {
    let expertWins = 0;
    let totalBlocks = 0;
    const bouts = 5;

    for (let b = 0; b < bouts; b++) {
      const engine = new CombatEngine({
        matchId: `ai-skill-${b}`,
        seed: 5500 + b * 31,
        arenaId: 'ancient_forest',
        fighters: ['ignis', 'ignis'], // Mirror match isolates AI skill!
        nicknames: ['ExpertAI', 'EasyAI'],
        roundTimeSeconds: 50,
        roundsToWin: 2,
      });
      const expert = new AIController(0, 'expert', 900 + b);
      const easy = new AIController(1, 'easy', 300 + b);

      let ticks = 0;
      while (engine.state.phase !== 'match_end' && ticks < 60 * 160) {
        engine.step(expert.nextInput(engine.state), easy.nextInput(engine.state));
        ticks++;
      }
      if (engine.state.winnerSlot === 0) expertWins += 1;
      totalBlocks += engine.state.fighters[0].stats.blocks;
    }

    expect(expertWins).toBeGreaterThanOrEqual(4);
    expect(totalBlocks).toBeGreaterThan(0);
  });
});
