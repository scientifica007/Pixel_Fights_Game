import { getFighterConfig } from '../characters/roster.js';
import { SeededRng } from '../combat-engine/prng.js';
import {
  createEmptyInput,
  type Difficulty,
  type FighterState,
  type InputState,
  type MatchState,
} from '../types/index.js';

interface DifficultyProfile {
  decisionInterval: number;   // ticks between tactical reconsiderations
  reactionDelayTicks: number; // fair human-like reaction delay (never reads raw player inputs!)
  blockChance: number;        // probability to defend when opponent visibly attacks
  dodgeChance: number;
  comboFollowupChance: number;
  specialUseChance: number;
  aggression: number;         // tendency to close distance & attack
  punishAccuracy: number;     // probability to punish opponent recovery whiff
  mistakeRate: number;        // idle/hesitation rate on lower tiers
}

const PROFILES: Record<Difficulty, DifficultyProfile> = {
  easy: {
    decisionInterval: 18,
    reactionDelayTicks: 18,
    blockChance: 0.18,
    dodgeChance: 0.06,
    comboFollowupChance: 0.15,
    specialUseChance: 0.18,
    aggression: 0.42,
    punishAccuracy: 0.15,
    mistakeRate: 0.32,
  },
  normal: {
    decisionInterval: 11,
    reactionDelayTicks: 11,
    blockChance: 0.42,
    dodgeChance: 0.18,
    comboFollowupChance: 0.45,
    specialUseChance: 0.42,
    aggression: 0.62,
    punishAccuracy: 0.45,
    mistakeRate: 0.15,
  },
  hard: {
    decisionInterval: 7,
    reactionDelayTicks: 6,
    blockChance: 0.66,
    dodgeChance: 0.30,
    comboFollowupChance: 0.72,
    specialUseChance: 0.68,
    aggression: 0.78,
    punishAccuracy: 0.72,
    mistakeRate: 0.05,
  },
  expert: {
    decisionInterval: 4,
    reactionDelayTicks: 3,
    blockChance: 0.80,
    dodgeChance: 0.42,
    comboFollowupChance: 0.88,
    specialUseChance: 0.85,
    aggression: 0.86,
    punishAccuracy: 0.88,
    mistakeRate: 0.01,
  },
};

type StrategyMode = 'approach' | 'pressure' | 'zone' | 'retreat' | 'guard';

interface ObservedOpp {
  x: number;
  y: number;
  attacking: boolean;
  recovering: boolean;
  grounded: boolean;
  projectileIncoming: boolean;
}

export class AIController {
  private readonly slot: 0 | 1;
  private readonly difficulty: Difficulty;
  private readonly profile: DifficultyProfile;
  private readonly rng: SeededRng;
  private observationQueue: ObservedOpp[] = [];
  private decisionCooldown = 0;
  private strategy: StrategyMode = 'approach';
  private strategyTimer = 0;
  private holdBlockTicks = 0;
  private comboStep = 0;
  private comboWindow = 0;
  private currentMove: 'left' | 'right' | 'none' = 'none';
  private lastAttackTick = -100;

  constructor(slot: 0 | 1, difficulty: Difficulty, seed = 1337) {
    this.slot = slot;
    this.difficulty = difficulty;
    this.profile = PROFILES[difficulty];
    this.rng = new SeededRng((seed ^ (slot * 0x9e3779b9)) >>> 0);
  }

  public getDifficulty(): Difficulty {
    return this.difficulty;
  }

  public nextInput(state: MatchState): InputState {
    const inp = createEmptyInput();
    if (state.phase !== 'fighting') {
      this.holdBlockTicks = 0;
      this.comboStep = 0;
      return inp;
    }

    const me = state.fighters[this.slot];
    const opp = state.fighters[this.slot === 0 ? 1 : 0];
    const cfg = getFighterConfig(me.id);

    // Record fair delayed observation of opponent's visible animation (never raw player inputs)
    const projIncoming = state.projectiles.some(
      (p) =>
        p.ownerSlot !== this.slot &&
        Math.abs(p.x - me.x) < 130 &&
        Math.sign(p.vx) === Math.sign(me.x - p.x),
    );
    const oppCfg = getFighterConfig(opp.id);
    const oppAtk = opp.activeAttack ? oppCfg.attacks[opp.activeAttack] : null;
    const oppRecovering = Boolean(oppAtk && opp.attackFrame >= oppAtk.startup + oppAtk.active);

    this.observationQueue.push({
      x: opp.x,
      y: opp.y,
      attacking: Boolean(opp.activeAttack && !oppRecovering),
      recovering: oppRecovering,
      grounded: opp.grounded,
      projectileIncoming: projIncoming,
    });
    if (this.observationQueue.length > this.profile.reactionDelayTicks + 1) {
      this.observationQueue.shift();
    }
    const obs = this.observationQueue[0];

    const dx = obs.x - me.x;
    const dist = Math.abs(dx);
    const dirToOpp: 1 | -1 = dx >= 0 ? 1 : -1;

    // Archetype preferred combat distance
    const preferredRange =
      cfg.archetype === 'flame'
        ? 95
        : cfg.archetype === 'defender'
          ? 64
          : cfg.archetype === 'aerial'
            ? 82
            : cfg.archetype === 'heavy'
              ? 68
              : 50;

    // Continue active block hold
    if (this.holdBlockTicks > 0) {
      this.holdBlockTicks -= 1;
      inp.block = true;
      return inp;
    }

    // Active combo chain follow-up (e.g. light -> kick -> heavy / special)
    if (this.comboWindow > 0) {
      this.comboWindow -= 1;
      if (me.activeAttack === null && me.attackCooldown === 0 && dist < 74) {
        if (this.comboStep === 1) {
          inp.kick = true;
          this.comboStep = 2;
          this.comboWindow = 20;
          this.lastAttackTick = state.tick;
          return inp;
        }
        if (this.comboStep === 2) {
          if (me.meter >= cfg.attacks.special.meterCost && this.rng.next() < this.profile.specialUseChance) {
            inp.special = true;
          } else {
            inp.heavy = true;
          }
          this.comboStep = 0;
          this.comboWindow = 0;
          this.lastAttackTick = state.tick;
          return inp;
        }
      }
    }

    // Defensive reaction to visible incoming attack or projectile
    if ((obs.attacking && dist < 96) || obs.projectileIncoming) {
      if (this.decisionCooldown <= 2) {
        const roll = this.rng.next();
        const defBonus = cfg.archetype === 'defender' ? 0.14 : 0;
        if (obs.projectileIncoming && me.grounded && roll < 0.35 + this.profile.dodgeChance * 0.5) {
          inp.up = true; // Jump over projectile!
          if (dirToOpp > 0) inp.right = true;
          else inp.left = true;
          this.decisionCooldown = this.profile.decisionInterval;
          return inp;
        }
        if (roll < this.profile.blockChance + defBonus) {
          inp.block = true;
          this.holdBlockTicks = 10 + this.rng.int(0, 8);
          this.decisionCooldown = Math.max(4, Math.floor(this.profile.decisionInterval * 0.6));
          return inp;
        }
        if (roll < this.profile.blockChance + this.profile.dodgeChance + defBonus && me.dodgeCooldown === 0) {
          inp.dodge = true;
          this.decisionCooldown = this.profile.decisionInterval;
          return inp;
        }
      }
    }

    // Reconsider strategy periodically
    this.strategyTimer -= 1;
    if (this.strategyTimer <= 0) {
      this.chooseStrategy(me, opp, dist, preferredRange, cfg.archetype);
    }

    // Apply movement based on current strategy
    if (this.decisionCooldown > 0) {
      this.decisionCooldown -= 1;
      if (this.currentMove === 'left') inp.left = true;
      else if (this.currentMove === 'right') inp.right = true;
      return inp;
    }
    this.decisionCooldown = this.profile.decisionInterval;

    // Lower-difficulty hesitation
    if (this.rng.next() < this.profile.mistakeRate) {
      this.currentMove = 'none';
      return inp;
    }

    // Punish whiffed opponent recovery!
    if (obs.recovering && dist < 76 && this.rng.next() < this.profile.punishAccuracy) {
      if (me.meter >= cfg.attacks.special.meterCost && this.rng.next() < this.profile.specialUseChance) {
        inp.special = true;
      } else {
        inp.heavy = true;
      }
      this.lastAttackTick = state.tick;
      return inp;
    }

    // Close-range combat choices
    if (dist <= 64) {
      this.currentMove = 'none';
      // Ensure facing/aggression
      if (state.tick - this.lastAttackTick >= 8 && this.rng.next() < this.profile.aggression) {
        const roll = this.rng.next();
        if (me.meter >= cfg.attacks.special.meterCost && roll < this.profile.specialUseChance * 0.42) {
          inp.special = true;
        } else if (roll < 0.48) {
          inp.light = true;
          if (this.rng.next() < this.profile.comboFollowupChance) {
            this.comboStep = 1;
            this.comboWindow = 22;
          }
        } else if (roll < 0.78) {
          inp.kick = true;
        } else {
          inp.heavy = true;
        }
        this.lastAttackTick = state.tick;
        return inp;
      }
      // Step back slightly if retreating or defender spacing
      if (this.strategy === 'retreat' || this.strategy === 'zone') {
        this.currentMove = dirToOpp > 0 ? 'left' : 'right';
      }
    } else if (dist <= 135) {
      // Mid-range: projectiles, dash-in, aerial approach, or pokes
      if (
        me.meter >= cfg.attacks.special.meterCost &&
        (cfg.specialBehavior === 'blaze_fireball' ||
          cfg.specialBehavior === 'shockwave_projectile' ||
          cfg.specialBehavior === 'shadow_blink_strike' ||
          cfg.specialBehavior === 'tempest_cyclone') &&
        this.rng.next() < this.profile.specialUseChance * 0.55
      ) {
        inp.special = true;
        this.lastAttackTick = state.tick;
        return inp;
      }

      if (cfg.archetype === 'aerial' && me.grounded && this.rng.next() < 0.28) {
        inp.up = true;
        if (dirToOpp > 0) inp.right = true;
        else inp.left = true;
        this.currentMove = dirToOpp > 0 ? 'right' : 'left';
        return inp;
      }

      if (
        (cfg.archetype === 'assassin' || cfg.archetype === 'rushdown') &&
        me.dashCooldown === 0 &&
        this.rng.next() < 0.35 * this.profile.aggression
      ) {
        inp.dash = true;
        if (dirToOpp > 0) inp.right = true;
        else inp.left = true;
        return inp;
      }

      if (this.strategy === 'retreat') {
        this.currentMove = dirToOpp > 0 ? 'left' : 'right';
      } else {
        this.currentMove = dirToOpp > 0 ? 'right' : 'left';
      }
    } else {
      // Far range: close in or throw ranged special
      if (
        me.meter >= cfg.attacks.special.meterCost &&
        (cfg.specialBehavior === 'blaze_fireball' || cfg.specialBehavior === 'shockwave_projectile') &&
        this.rng.next() < this.profile.specialUseChance * 0.5
      ) {
        inp.special = true;
        this.lastAttackTick = state.tick;
        return inp;
      }
      if (me.dashCooldown === 0 && this.rng.next() < 0.32 * this.profile.aggression) {
        inp.dash = true;
      }
      this.currentMove = dirToOpp > 0 ? 'right' : 'left';
    }

    if (this.currentMove === 'left') inp.left = true;
    else if (this.currentMove === 'right') inp.right = true;
    return inp;
  }

  private chooseStrategy(
    me: FighterState,
    opp: FighterState,
    dist: number,
    preferredRange: number,
    archetype: string,
  ): void {
    this.strategyTimer = 35 + this.rng.int(0, 45);
    const hpRatio = me.hp / me.maxHp;
    const oppHpRatio = opp.hp / opp.maxHp;
    const roll = this.rng.next();

    if (hpRatio < 0.28 && oppHpRatio > 0.45 && roll < 0.45) {
      this.strategy = archetype === 'defender' || archetype === 'flame' ? 'zone' : 'pressure';
    } else if (dist > preferredRange + 25) {
      this.strategy = 'approach';
    } else if (archetype === 'flame' && roll < 0.45) {
      this.strategy = 'zone';
    } else if (archetype === 'defender' && roll < 0.4) {
      this.strategy = 'guard';
    } else if (roll < 0.72) {
      this.strategy = 'pressure';
    } else {
      this.strategy = 'retreat';
    }
  }
}
