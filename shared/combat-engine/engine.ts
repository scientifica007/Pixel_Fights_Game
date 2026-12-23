import { getFighterConfig } from '../characters/roster.js';
import {
  GROUND_Y,
  STAGE_LEFT,
  STAGE_RIGHT,
  TICK_RATE,
  createEmptyInput,
  type AttackFrameData,
  type AttackKind,
  type CombatEvent,
  type FighterAnimation,
  type FighterConfig,
  type FighterId,
  type FighterState,
  type InputState,
  type MatchConfig,
  type MatchState,
  type ProjectileState,
  type Rect,
} from '../types/index.js';

const INTRO_TICKS = 65;
const ROUND_BANNER_TICKS = 60;
const KO_SLOWMO_TICKS = 70;
const ROUND_END_TICKS = 80;
const PARRY_WINDOW_FRAMES = 6;
const DODGE_DURATION = 16;
const DODGE_INVULN = 12;
const DODGE_COOLDOWN = 44;
const DASH_DURATION = 10;
const DASH_COOLDOWN = 22;
const KNOCKDOWN_DURATION = 34;
const RECOVERY_DURATION = 18;
const WAKEUP_INVULN = 20;
const MAX_COMBO_BEFORE_FORCED_KD = 5;
const COMBO_SCALING = [1.0, 0.85, 0.72, 0.58, 0.45];

const ANIM_FRAME_COUNTS: Record<FighterAnimation, number> = {
  intro: 4,
  idle: 4,
  walk_forward: 4,
  walk_backward: 4,
  dash: 3,
  jump: 3,
  fall: 2,
  crouch: 2,
  light_attack: 4,
  heavy_attack: 5,
  kick: 4,
  special_attack: 6,
  block: 2,
  dodge: 3,
  hit_reaction: 3,
  knockback: 3,
  knockdown: 3,
  recovery: 3,
  victory: 4,
  defeat: 2,
};

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class CombatEngine {
  public state: MatchState;
  private configs: [FighterConfig, FighterConfig];
  private nextAttackInstanceId = 1;
  private nextProjectileId = 1;
  private hitByAttackInstance: [Set<number>, Set<number>] = [new Set(), new Set()];
  private prevInputs: [InputState, InputState] = [createEmptyInput(), createEmptyInput()];
  private roundStartTick = 0;

  constructor(config: MatchConfig) {
    this.configs = [getFighterConfig(config.fighters[0]), getFighterConfig(config.fighters[1])];
    const maxRoundTicks = Math.max(15, config.roundTimeSeconds) * TICK_RATE;

    this.state = {
      matchId: config.matchId,
      seed: config.seed >>> 0,
      tick: 0,
      arenaId: config.arenaId,
      phase: config.trainingMode ? 'fighting' : 'intro',
      phaseTimer: config.trainingMode ? 0 : INTRO_TICKS,
      round: 1,
      roundsToWin: Math.max(1, config.roundsToWin || 2),
      roundTimerTicks: maxRoundTicks,
      maxRoundTicks,
      hitstopFrames: 0,
      screenShake: 0,
      trainingMode: Boolean(config.trainingMode),
      fighters: [
        this.createFighterState(0, config.fighters[0], config.nicknames[0] || this.configs[0].name, 0),
        this.createFighterState(1, config.fighters[1], config.nicknames[1] || this.configs[1].name, 0),
      ],
      projectiles: [],
      roundResults: [],
      winnerSlot: null,
      endReason: null,
      recentEvents: [],
    };

    if (config.trainingMode) {
      this.state.fighters[0].anim = 'idle';
      this.state.fighters[1].anim = 'idle';
      this.state.fighters[0].meter = 100;
      this.state.fighters[1].meter = 100;
    }
  }

  private createFighterState(
    slot: 0 | 1,
    id: FighterId,
    nickname: string,
    roundsWon: number,
  ): FighterState {
    const cfg = getFighterConfig(id);
    return {
      slot,
      id,
      nickname,
      x: slot === 0 ? 150 : 330,
      y: GROUND_Y,
      vx: 0,
      vy: 0,
      facing: slot === 0 ? 1 : -1,
      grounded: true,
      crouching: false,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      meter: 20,
      anim: 'intro',
      animFrame: 0,
      animTick: 0,
      stateTimer: 0,
      hitstun: 0,
      blockstun: 0,
      invulnFrames: 0,
      armoredFrames: 0,
      blockHoldFrames: 0,
      dashTimer: 0,
      dashCooldown: 0,
      dodgeCooldown: 0,
      attackCooldown: 0,
      activeAttack: null,
      attackFrame: 0,
      attackInstanceId: 0,
      attackHitsLanded: 0,
      comboCount: 0,
      comboTimer: 0,
      roundsWon,
      hitFlashFrames: 0,
      parryFlashFrames: 0,
      bufferedAttack: null,
      bufferTimer: 0,
      stats: {
        attacks: 0,
        hits: 0,
        blocks: 0,
        parries: 0,
        specials: 0,
        maxCombo: 0,
        damageDealt: 0,
      },
    };
  }

  public getHurtbox(f: FighterState): Rect {
    const cfg = this.configs[f.slot];
    const h = f.crouching ? cfg.crouchHeight : f.anim === 'knockdown' ? 18 : cfg.height;
    return {
      x: f.x - cfg.width * 0.5,
      y: f.y - h,
      w: cfg.width,
      h,
    };
  }

  public getActiveHitbox(f: FighterState): Rect | null {
    if (!f.activeAttack) return null;
    const atk = this.configs[f.slot].attacks[f.activeAttack];
    if (f.attackFrame < atk.startup || f.attackFrame >= atk.startup + atk.active) {
      return null;
    }
    const reachX = f.facing === 1 ? f.x + 4 : f.x - 4 - atk.range;
    return {
      x: reachX,
      y: f.y - atk.offsetY - atk.height * 0.5,
      w: atk.range,
      h: atk.height,
    };
  }

  public forceEndMatch(
    winnerSlot: 0 | 1 | null,
    reason: 'forfeit' | 'disconnect' | 'admin_terminated',
  ): void {
    if (this.state.phase === 'match_end') return;
    this.state.phase = 'match_end';
    this.state.winnerSlot = winnerSlot;
    this.state.endReason = reason;
    this.state.phaseTimer = 0;
    this.emitEvent({
      tick: this.state.tick,
      type: 'match_end',
      winnerSlot,
      reason,
    });
  }

  public step(input0: InputState, input1: InputState): CombatEvent[] {
    this.state.tick += 1;
    const events: CombatEvent[] = [];
    this.state.recentEvents = events;

    if (this.state.screenShake > 0) {
      this.state.screenShake = Math.max(0, this.state.screenShake - 0.65);
    }

    if (this.state.phase === 'match_end') {
      this.advanceVisualAnimationsOnly();
      return events;
    }

    // Handle hitstop freeze frames (adds crisp arcade impact weight!)
    if (this.state.hitstopFrames > 0) {
      this.state.hitstopFrames -= 1;
      for (const f of this.state.fighters) {
        if (f.hitFlashFrames > 0) f.hitFlashFrames -= 1;
        if (f.parryFlashFrames > 0) f.parryFlashFrames -= 1;
      }
      return events;
    }

    // Phase state machine
    if (this.state.phase === 'intro') {
      this.state.phaseTimer -= 1;
      this.advanceVisualAnimationsOnly();
      if (this.state.phaseTimer <= 0) {
        this.state.phase = 'round_banner';
        this.state.phaseTimer = ROUND_BANNER_TICKS;
        for (const f of this.state.fighters) {
          this.setAnim(f, 'idle');
        }
        this.emitEvent({ tick: this.state.tick, type: 'round_start' });
      }
      this.prevInputs = [{ ...input0 }, { ...input1 }];
      return events;
    }

    if (this.state.phase === 'round_banner') {
      this.state.phaseTimer -= 1;
      this.advanceVisualAnimationsOnly();
      if (this.state.phaseTimer <= 0) {
        this.state.phase = 'fighting';
        this.roundStartTick = this.state.tick;
      }
      this.prevInputs = [{ ...input0 }, { ...input1 }];
      return events;
    }

    if (this.state.phase === 'ko_slowmo') {
      this.state.phaseTimer -= 1;
      // Slow-mo physics every 3 ticks for dramatic arcade KO finish
      if (this.state.phaseTimer % 3 === 0) {
        this.stepFighterPhysics(this.state.fighters[0]);
        this.stepFighterPhysics(this.state.fighters[1]);
        this.advanceVisualAnimationsOnly();
      }
      if (this.state.phaseTimer <= 0) {
        this.concludeRound();
      }
      this.prevInputs = [{ ...input0 }, { ...input1 }];
      return events;
    }

    if (this.state.phase === 'round_end') {
      this.state.phaseTimer -= 1;
      this.advanceVisualAnimationsOnly();
      if (this.state.phaseTimer <= 0) {
        this.startNextRound();
      }
      this.prevInputs = [{ ...input0 }, { ...input1 }];
      return events;
    }

    // --- FIGHTING PHASE ---
    const inputs: [InputState, InputState] = [input0, input1];

    // Update each fighter's controls, timers, attacks, and physics
    for (let slot = 0 as 0 | 1; slot <= 1; slot = (slot + 1) as 0 | 1) {
      this.updateFighter(slot, inputs[slot], this.prevInputs[slot]);
    }

    // Pushbox separation so fighters never overlap or trap each other in corners
    this.resolvePushboxes();

    // Auto-facing when grounded and not locked in an attack/hitstun/knockdown
    this.updateAutoFacing();

    // Update projectiles
    this.updateProjectiles();

    // Resolve melee and projectile collisions symmetrically
    this.resolveCombatCollisions();

    // Training mode auto-regen after short pause
    if (this.state.trainingMode) {
      for (const f of this.state.fighters) {
        if (f.hitstun === 0 && f.comboTimer === 0 && f.hp < f.maxHp) {
          f.hp = Math.min(f.maxHp, f.hp + 8);
        }
        if (f.meter < 100 && f.activeAttack === null) {
          f.meter = Math.min(100, f.meter + 0.5);
        }
      }
    } else {
      // Round timer countdown
      if (this.state.roundTimerTicks > 0) {
        this.state.roundTimerTicks -= 1;
      }

      // Check KO / Simultaneous KO / Timeout
      const f0 = this.state.fighters[0];
      const f1 = this.state.fighters[1];
      if (f0.hp <= 0 || f1.hp <= 0) {
        this.triggerKoPhase();
      } else if (this.state.roundTimerTicks <= 0) {
        this.concludeRound('timeout');
      }
    }

    this.prevInputs = [{ ...input0 }, { ...input1 }];
    return events;
  }

  private emitEvent(ev: CombatEvent): void {
    this.state.recentEvents.push(ev);
  }

  private setAnim(f: FighterState, anim: FighterAnimation): void {
    if (f.anim !== anim) {
      f.anim = anim;
      f.animFrame = 0;
      f.animTick = 0;
    }
  }

  private advanceAnim(f: FighterState, ticksPerFrame: number, loop = true): void {
    f.animTick += 1;
    const count = ANIM_FRAME_COUNTS[f.anim] || 1;
    if (f.animTick >= ticksPerFrame) {
      f.animTick = 0;
      if (loop) {
        f.animFrame = (f.animFrame + 1) % count;
      } else {
        f.animFrame = Math.min(count - 1, f.animFrame + 1);
      }
    }
  }

  private advanceVisualAnimationsOnly(): void {
    for (const f of this.state.fighters) {
      if (f.hitFlashFrames > 0) f.hitFlashFrames -= 1;
      if (f.parryFlashFrames > 0) f.parryFlashFrames -= 1;
      const loop =
        f.anim === 'idle' ||
        f.anim === 'victory' ||
        f.anim === 'walk_forward' ||
        f.anim === 'walk_backward';
      this.advanceAnim(f, f.anim === 'intro' ? 14 : 9, loop);
    }
  }

  private updateFighter(slot: 0 | 1, inp: InputState, prev: InputState): void {
    const f = this.state.fighters[slot];
    const cfg = this.configs[slot];

    // Decrement cooldowns and visual timers
    if (f.invulnFrames > 0) f.invulnFrames -= 1;
    if (f.armoredFrames > 0) f.armoredFrames -= 1;
    if (f.dashCooldown > 0) f.dashCooldown -= 1;
    if (f.dodgeCooldown > 0) f.dodgeCooldown -= 1;
    if (f.attackCooldown > 0) f.attackCooldown -= 1;
    if (f.hitFlashFrames > 0) f.hitFlashFrames -= 1;
    if (f.parryFlashFrames > 0) f.parryFlashFrames -= 1;
    if (f.comboTimer > 0) {
      f.comboTimer -= 1;
      if (f.comboTimer === 0) f.comboCount = 0;
    }
    if (f.bufferTimer > 0) {
      f.bufferTimer -= 1;
      if (f.bufferTimer === 0) f.bufferedAttack = null;
    }

    // Input buffering on fresh button press (6-frame buffer window)
    const freshAttack = this.detectFreshAttack(inp, prev);
    if (freshAttack) {
      f.bufferedAttack = freshAttack;
      f.bufferTimer = 6;
    }

    // 1. Knockdown & Recovery states
    if (f.anim === 'knockdown') {
      f.stateTimer -= 1;
      this.stepFighterPhysics(f);
      this.advanceAnim(f, 8, false);
      if (f.stateTimer <= 0 && f.grounded) {
        this.setAnim(f, 'recovery');
        f.stateTimer = RECOVERY_DURATION;
        f.invulnFrames = WAKEUP_INVULN;
      }
      return;
    }

    if (f.anim === 'recovery') {
      f.stateTimer -= 1;
      f.vx *= 0.8;
      this.stepFighterPhysics(f);
      this.advanceAnim(f, 6, false);
      if (f.stateTimer <= 0) {
        this.setAnim(f, 'idle');
      }
      return;
    }

    // 2. Hitstun / Knockback
    if (f.hitstun > 0) {
      f.hitstun -= 1;
      f.activeAttack = null;
      f.crouching = false;
      this.stepFighterPhysics(f);
      if (!f.grounded && f.anim === 'knockback') {
        this.advanceAnim(f, 6, false);
      } else if (f.grounded && f.anim === 'knockback') {
        this.setAnim(f, 'knockdown');
        f.stateTimer = KNOCKDOWN_DURATION;
        f.hitstun = 0;
        f.vx *= 0.35;
        this.emitEvent({ tick: this.state.tick, type: 'knockdown', defenderSlot: slot, x: f.x, y: f.y });
      } else {
        this.advanceAnim(f, 5, false);
      }
      if (f.hitstun === 0 && f.anim === 'hit_reaction') {
        this.setAnim(f, 'idle');
      }
      return;
    }

    // 3. Blockstun
    if (f.blockstun > 0) {
      f.blockstun -= 1;
      f.vx *= 0.78;
      this.stepFighterPhysics(f);
      this.advanceAnim(f, 6, true);
      if (f.blockstun === 0 && !inp.block) {
        this.setAnim(f, 'idle');
      }
      return;
    }

    // 4. Active Dodge state
    if (f.anim === 'dodge') {
      f.stateTimer -= 1;
      f.vx *= 0.88;
      this.stepFighterPhysics(f);
      this.advanceAnim(f, 5, false);
      if (f.stateTimer <= 0) {
        this.setAnim(f, 'idle');
      }
      return;
    }

    // 5. Active Attack execution
    if (f.activeAttack) {
      const atk = cfg.attacks[f.activeAttack];
      const totalFrames = atk.startup + atk.active + atk.recovery;
      f.attackFrame += 1;

      // Sync sprite animation frame directly to startup / active / recovery phases!
      this.syncAttackAnimFrame(f, atk);

      // Special fighter movement & projectile launches on startup->active frame
      if (f.activeAttack === 'special') {
        this.handleSpecialFrame(f, cfg, atk);
      } else if (f.attackFrame === atk.startup && f.grounded) {
        // Subtle forward step on attacks for natural weight
        f.vx = f.facing * (f.activeAttack === 'heavy' ? 3.2 : 1.6);
      }

      if (f.grounded) f.vx *= 0.82;
      this.stepFighterPhysics(f);

      if (f.attackFrame >= totalFrames) {
        f.activeAttack = null;
        f.attackFrame = 0;
        f.attackCooldown = atk.cooldown;
        this.setAnim(f, f.grounded ? 'idle' : 'fall');
      }
      return;
    }

    // 6. Active Dash movement
    if (f.dashTimer > 0) {
      f.dashTimer -= 1;
      this.stepFighterPhysics(f);
      this.advanceAnim(f, 4, true);
      // Allow canceling dash into an attack!
      if (f.bufferedAttack && this.tryStartAttack(f, cfg, f.bufferedAttack)) {
        f.dashTimer = 0;
        return;
      }
      if (f.dashTimer === 0) {
        f.vx *= 0.4;
        this.setAnim(f, 'idle');
      }
      return;
    }

    // 7. Actionable neutral state
    // Check Dodge trigger (dedicated dodge button OR block + back pressed freshly)
    const freshDodge = inp.dodge && !prev.dodge;
    const holdingBack = (f.facing === 1 && inp.left) || (f.facing === -1 && inp.right);
    if (freshDodge && f.grounded && f.dodgeCooldown === 0) {
      this.setAnim(f, 'dodge');
      f.stateTimer = DODGE_DURATION;
      f.invulnFrames = DODGE_INVULN;
      f.dodgeCooldown = DODGE_COOLDOWN;
      f.vx = (holdingBack ? -f.facing : f.facing) * (cfg.dashSpeed * 0.92);
      f.crouching = false;
      this.emitEvent({ tick: this.state.tick, type: 'dodge', attackerSlot: slot, x: f.x, y: f.y });
      this.stepFighterPhysics(f);
      return;
    }

    // Check Block
    if (inp.block && f.grounded) {
      f.blockHoldFrames += 1;
      f.crouching = inp.down;
      f.vx *= 0.65;
      this.setAnim(f, 'block');
      this.advanceAnim(f, 8, true);
      this.stepFighterPhysics(f);
      return;
    } else {
      f.blockHoldFrames = 0;
    }

    // Check buffered or freshly pressed attack
    if (f.bufferedAttack && f.attackCooldown === 0) {
      if (this.tryStartAttack(f, cfg, f.bufferedAttack)) {
        this.stepFighterPhysics(f);
        return;
      }
    }

    // Check Dash
    const freshDash = inp.dash && !prev.dash;
    if (freshDash && f.grounded && f.dashCooldown === 0) {
      const dir = inp.left ? -1 : inp.right ? 1 : f.facing;
      f.dashTimer = DASH_DURATION;
      f.dashCooldown = DASH_COOLDOWN;
      f.vx = dir * cfg.dashSpeed;
      f.crouching = false;
      this.setAnim(f, 'dash');
      this.emitEvent({ tick: this.state.tick, type: 'dash', attackerSlot: slot, x: f.x, y: f.y });
      this.stepFighterPhysics(f);
      return;
    }

    // Check Jump
    if (inp.up && !prev.up && f.grounded) {
      f.vy = cfg.jumpVelocity;
      f.grounded = false;
      f.crouching = false;
      if (inp.left) f.vx = -cfg.walkSpeed * 1.1;
      else if (inp.right) f.vx = cfg.walkSpeed * 1.1;
      this.setAnim(f, 'jump');
      this.emitEvent({ tick: this.state.tick, type: 'jump', attackerSlot: slot, x: f.x, y: f.y });
      this.stepFighterPhysics(f);
      return;
    }

    // Crouch or horizontal walk
    if (f.grounded) {
      if (inp.down) {
        f.crouching = true;
        f.vx *= 0.55;
        this.setAnim(f, 'crouch');
        this.advanceAnim(f, 10, true);
      } else {
        f.crouching = false;
        const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        if (moveDir !== 0) {
          const movingForward = moveDir === f.facing;
          f.vx = moveDir * (movingForward ? cfg.walkSpeed : cfg.backWalkSpeed);
          this.setAnim(f, movingForward ? 'walk_forward' : 'walk_backward');
          this.advanceAnim(f, 6, true);
        } else {
          f.vx *= 0.65;
          if (Math.abs(f.vx) < 0.1) f.vx = 0;
          this.setAnim(f, 'idle');
          this.advanceAnim(f, 9, true);
        }
      }
    } else {
      // Slight air steering
      const airDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      f.vx = clamp(f.vx + airDir * 0.18, -cfg.walkSpeed * 1.25, cfg.walkSpeed * 1.25);
      this.setAnim(f, f.vy < 0 ? 'jump' : 'fall');
      this.advanceAnim(f, 7, false);
    }

    this.stepFighterPhysics(f);
  }

  private detectFreshAttack(inp: InputState, prev: InputState): AttackKind | null {
    if (inp.special && !prev.special) return 'special';
    if (inp.heavy && !prev.heavy) return 'heavy';
    if (inp.kick && !prev.kick) return 'kick';
    if (inp.light && !prev.light) return 'light';
    return null;
  }

  private tryStartAttack(f: FighterState, cfg: FighterConfig, kind: AttackKind): boolean {
    const atk = cfg.attacks[kind];
    if (kind === 'special' && f.meter < atk.meterCost) {
      return false;
    }
    if (kind === 'special') {
      f.meter = Math.max(0, f.meter - atk.meterCost);
      f.stats.specials += 1;
      this.emitEvent({
        tick: this.state.tick,
        type: 'special',
        attackerSlot: f.slot,
        x: f.x,
        y: f.y - 42,
        attackKind: 'special',
      });
    }
    f.stats.attacks += 1;
    f.activeAttack = kind;
    f.attackFrame = 0;
    f.attackInstanceId = this.nextAttackInstanceId++;
    f.attackHitsLanded = 0;
    f.bufferedAttack = null;
    f.bufferTimer = 0;
    f.crouching = false;

    const animMap: Record<AttackKind, FighterAnimation> = {
      light: 'light_attack',
      heavy: 'heavy_attack',
      kick: 'kick',
      special: 'special_attack',
    };
    this.setAnim(f, animMap[kind]);
    return true;
  }

  private syncAttackAnimFrame(f: FighterState, atk: AttackFrameData): void {
    const count = ANIM_FRAME_COUNTS[f.anim];
    if (f.attackFrame < atk.startup) {
      // Windup frames
      const ratio = f.attackFrame / Math.max(1, atk.startup);
      f.animFrame = Math.min(Math.max(0, Math.floor(count * 0.35) - 1), Math.floor(ratio * Math.max(1, Math.floor(count * 0.35))));
    } else if (f.attackFrame < atk.startup + atk.active) {
      // Active strike frames — visibly extended exactly when hitbox is live!
      const activeRatio = (f.attackFrame - atk.startup) / Math.max(1, atk.active);
      const startActiveIdx = Math.max(1, Math.floor(count * 0.35));
      const endActiveIdx = Math.max(startActiveIdx, count - 2);
      f.animFrame = Math.min(endActiveIdx, startActiveIdx + Math.floor(activeRatio * (endActiveIdx - startActiveIdx + 1)));
    } else {
      // Recovery frame
      f.animFrame = count - 1;
    }
  }

  private handleSpecialFrame(f: FighterState, cfg: FighterConfig, atk: AttackFrameData): void {
    const opp = this.state.fighters[f.slot === 0 ? 1 : 0];
    if (cfg.specialBehavior === 'shockwave_projectile' && f.attackFrame === atk.startup) {
      this.state.screenShake = Math.max(this.state.screenShake, 5);
      this.state.projectiles.push({
        id: this.nextProjectileId++,
        ownerSlot: f.slot,
        fighterId: f.id,
        x: f.x + f.facing * 26,
        y: GROUND_Y - 14,
        vx: f.facing * 5.2,
        vy: 0,
        radius: 16,
        damage: 98,
        chipDamage: 18,
        knockbackX: 8.5,
        knockbackY: -4.2,
        hitstun: 22,
        ttl: 56,
        color: '#44e4ff',
        coreColor: '#ffffff',
        style: 'shockwave',
        active: true,
      });
    } else if (cfg.specialBehavior === 'blaze_fireball' && f.attackFrame === atk.startup) {
      this.state.projectiles.push({
        id: this.nextProjectileId++,
        ownerSlot: f.slot,
        fighterId: f.id,
        x: f.x + f.facing * 28,
        y: f.y - 44,
        vx: f.facing * 6.8,
        vy: 0,
        radius: 13,
        damage: 94,
        chipDamage: 18,
        knockbackX: 7.5,
        knockbackY: -3.2,
        hitstun: 20,
        ttl: 60,
        color: '#ff6a1a',
        coreColor: '#fff088',
        style: 'fireball',
        active: true,
      });
    } else if (cfg.specialBehavior === 'shadow_blink_strike') {
      if (f.attackFrame === 3) {
        f.invulnFrames = Math.max(f.invulnFrames, 8);
      }
      if (f.attackFrame === atk.startup) {
        // Phase dash swiftly toward opponent
        const targetX = clamp(opp.x - f.facing * 36, STAGE_LEFT, STAGE_RIGHT);
        f.x = f.x + clamp(targetX - f.x, -110, 110);
        f.vx = f.facing * 5.5;
      }
    } else if (cfg.specialBehavior === 'tempest_cyclone') {
      if (f.attackFrame === atk.startup) {
        f.vy = -8.4;
        f.grounded = false;
        f.vx = f.facing * 4.2;
        this.state.projectiles.push({
          id: this.nextProjectileId++,
          ownerSlot: f.slot,
          fighterId: f.id,
          x: f.x + f.facing * 24,
          y: f.y - 36,
          vx: f.facing * 4.4,
          vy: -0.6,
          radius: 15,
          damage: 76,
          chipDamage: 14,
          knockbackX: 5.0,
          knockbackY: -6.4,
          hitstun: 21,
          ttl: 44,
          color: '#5cffd6',
          coreColor: '#e8fff9',
          style: 'cyclone',
          active: true,
        });
      }
    } else if (cfg.specialBehavior === 'aegis_counter_bash') {
      if (f.attackFrame >= 2 && f.attackFrame <= atk.startup + 6) {
        // Armored kinetic shield advance!
        f.armoredFrames = Math.max(f.armoredFrames, 2);
      }
      if (f.attackFrame >= atk.startup && f.attackFrame < atk.startup + atk.active) {
        f.vx = f.facing * 4.8;
      }
    } else if (cfg.specialBehavior === 'feral_frenzy_rush') {
      if (f.attackFrame >= atk.startup && f.attackFrame < atk.startup + atk.active) {
        f.vx = f.facing * 5.8;
      }
    }
  }

  private stepFighterPhysics(f: FighterState): void {
    const cfg = this.configs[f.slot];
    f.x += f.vx;
    f.y += f.vy;

    if (!f.grounded) {
      f.vy += cfg.gravity;
      if (f.y >= GROUND_Y) {
        f.y = GROUND_Y;
        f.vy = 0;
        f.grounded = true;
        if (f.anim === 'jump' || f.anim === 'fall') {
          this.setAnim(f, 'idle');
        }
      }
    } else {
      f.y = GROUND_Y;
      f.vy = 0;
    }

    // Clamp strictly inside stage boundaries
    f.x = clamp(f.x, STAGE_LEFT, STAGE_RIGHT);
  }

  private resolvePushboxes(): void {
    const f0 = this.state.fighters[0];
    const f1 = this.state.fighters[1];
    // Allow jumping cleanly over opponent
    if (Math.abs(f0.y - f1.y) > 46) return;
    if (f0.anim === 'dodge' || f1.anim === 'dodge') return;

    const minDist = (this.configs[0].width + this.configs[1].width) * 0.44;
    const dx = f1.x - f0.x;
    const absDx = Math.abs(dx);
    if (absDx < minDist) {
      const push = (minDist - absDx) * 0.5;
      const dir = dx >= 0 ? 1 : -1;
      f0.x = clamp(f0.x - dir * push, STAGE_LEFT, STAGE_RIGHT);
      f1.x = clamp(f1.x + dir * push, STAGE_LEFT, STAGE_RIGHT);
    }
  }

  private updateAutoFacing(): void {
    const f0 = this.state.fighters[0];
    const f1 = this.state.fighters[1];
    const dx = f1.x - f0.x;
    if (Math.abs(dx) < 2) return;

    const canFace = (f: FighterState): boolean =>
      f.grounded &&
      f.activeAttack === null &&
      f.hitstun === 0 &&
      f.anim !== 'knockdown' &&
      f.anim !== 'knockback' &&
      f.anim !== 'dodge';

    if (canFace(f0)) f0.facing = dx >= 0 ? 1 : -1;
    if (canFace(f1)) f1.facing = dx >= 0 ? -1 : 1;
  }

  private updateProjectiles(): void {
    for (const p of this.state.projectiles) {
      if (!p.active) continue;
      p.x += p.vx;
      p.y += p.vy;
      p.ttl -= 1;
      if (p.ttl <= 0 || p.x < STAGE_LEFT - 24 || p.x > STAGE_RIGHT + 24) {
        p.active = false;
      }
    }
    this.state.projectiles = this.state.projectiles.filter((p) => p.active);
  }

  private resolveCombatCollisions(): void {
    const f0 = this.state.fighters[0];
    const f1 = this.state.fighters[1];

    // Check melee hits for both slots before applying KO so double-KO trades are possible!
    this.checkMeleeHit(f0, f1);
    this.checkMeleeHit(f1, f0);

    // Check projectile hits
    for (const proj of this.state.projectiles) {
      if (!proj.active) continue;
      const defender = this.state.fighters[proj.ownerSlot === 0 ? 1 : 0];
      const attacker = this.state.fighters[proj.ownerSlot];
      if (defender.invulnFrames > 0 || defender.anim === 'knockdown') continue;

      const projRect: Rect = {
        x: proj.x - proj.radius,
        y: proj.y - proj.radius,
        w: proj.radius * 2,
        h: proj.radius * 2,
      };
      if (rectsOverlap(projRect, this.getHurtbox(defender))) {
        proj.active = false;
        this.applyImpact(
          attacker,
          defender,
          {
            damage: proj.damage,
            chipDamage: proj.chipDamage,
            knockbackX: proj.knockbackX,
            knockbackY: proj.knockbackY,
            hitstun: proj.hitstun,
            blockstun: Math.floor(proj.hitstun * 0.65),
            hitstop: 5,
            causesKnockdown: false,
            meterGain: 6,
            kind: 'special',
          },
          proj.x,
          proj.y,
        );
      }
    }
    this.state.projectiles = this.state.projectiles.filter((p) => p.active);
  }

  private checkMeleeHit(attacker: FighterState, defender: FighterState): void {
    if (!attacker.activeAttack) return;
    if (defender.invulnFrames > 0 || defender.anim === 'knockdown') return;

    const hitbox = this.getActiveHitbox(attacker);
    if (!hitbox) return;

    const atk = this.configs[attacker.slot].attacks[attacker.activeAttack];
    const maxHits = atk.multiHit ?? 1;
    // Compute sub-hit ID so single attacks hit strictly ONCE (or up to multiHit intervals)
    const subIdx =
      maxHits > 1
        ? Math.min(maxHits - 1, Math.floor(((attacker.attackFrame - atk.startup) / Math.max(1, atk.active)) * maxHits))
        : 0;
    const hitKey = attacker.attackInstanceId * 16 + subIdx;

    if (this.hitByAttackInstance[defender.slot].has(hitKey)) {
      return;
    }

    const hurtbox = this.getHurtbox(defender);
    if (!rectsOverlap(hitbox, hurtbox)) return;

    this.hitByAttackInstance[defender.slot].add(hitKey);
    // Keep Set bounded
    if (this.hitByAttackInstance[defender.slot].size > 32) {
      const oldest = this.hitByAttackInstance[defender.slot].values().next().value;
      if (oldest !== undefined) this.hitByAttackInstance[defender.slot].delete(oldest);
    }

    attacker.attackHitsLanded += 1;
    const impactX = (Math.max(hitbox.x, hurtbox.x) + Math.min(hitbox.x + hitbox.w, hurtbox.x + hurtbox.w)) * 0.5;
    const impactY = (Math.max(hitbox.y, hurtbox.y) + Math.min(hitbox.y + hitbox.h, hurtbox.y + hurtbox.h)) * 0.5;

    this.applyImpact(
      attacker,
      defender,
      {
        damage: atk.damage,
        chipDamage: atk.chipDamage,
        knockbackX: atk.knockbackX,
        knockbackY: atk.knockbackY,
        hitstun: atk.hitstun,
        blockstun: atk.blockstun,
        hitstop: atk.hitstop,
        causesKnockdown: atk.causesKnockdown && (maxHits === 1 || subIdx === maxHits - 1),
        meterGain: atk.meterGain,
        kind: atk.kind,
      },
      impactX,
      impactY,
    );
  }

  private applyImpact(
    attacker: FighterState,
    defender: FighterState,
    hit: {
      damage: number;
      chipDamage: number;
      knockbackX: number;
      knockbackY: number;
      hitstun: number;
      blockstun: number;
      hitstop: number;
      causesKnockdown: boolean;
      meterGain: number;
      kind: AttackKind;
    },
    impactX: number,
    impactY: number,
  ): void {
    const defCfg = this.configs[defender.slot];
    const dir = attacker.x <= defender.x ? 1 : -1;

    // Check Block / Perfect Parry (must be blocking and facing attacker)
    const isBlocking = defender.anim === 'block' && defender.facing === -dir;
    if (isBlocking) {
      const isParry = defender.blockHoldFrames > 0 && defender.blockHoldFrames <= PARRY_WINDOW_FRAMES;
      if (isParry) {
        defender.stats.parries += 1;
        defender.stats.blocks += 1;
        defender.meter = Math.min(100, defender.meter + 18);
        defender.parryFlashFrames = 12;
        defender.blockstun = 2; // Huge frame advantage for counterattack!
        attacker.vx = -dir * 4.5;
        this.state.hitstopFrames = Math.max(this.state.hitstopFrames, 6);
        this.emitEvent({
          tick: this.state.tick,
          type: 'parry',
          attackerSlot: attacker.slot,
          defenderSlot: defender.slot,
          x: impactX,
          y: impactY,
          damage: 0,
          attackKind: hit.kind,
        });
        return;
      }

      const chip = Math.max(1, Math.round(hit.chipDamage * defCfg.defenseMultiplier));
      // Chip damage cannot KO on normal light/kick; can reduce to 1 HP unless special
      const minHp = hit.kind === 'special' ? 0 : 1;
      defender.hp = Math.max(minHp, defender.hp - chip);
      defender.blockstun = hit.blockstun;
      defender.vx = dir * hit.knockbackX * 0.55;
      defender.meter = Math.min(100, defender.meter + 6);
      defender.stats.blocks += 1;
      attacker.meter = Math.min(100, attacker.meter + Math.floor(hit.meterGain * 0.5));
      this.state.hitstopFrames = Math.max(this.state.hitstopFrames, Math.max(2, hit.hitstop - 2));
      this.emitEvent({
        tick: this.state.tick,
        type: 'block',
        attackerSlot: attacker.slot,
        defenderSlot: defender.slot,
        x: impactX,
        y: impactY,
        damage: chip,
        attackKind: hit.kind,
      });
      return;
    }

    // Combo scaling & anti-infinite stunlock protection
    defender.comboCount += 1;
    defender.comboTimer = 42;
    const scaleIdx = Math.min(COMBO_SCALING.length - 1, defender.comboCount - 1);
    const scale = COMBO_SCALING[scaleIdx];
    const finalDamage = Math.max(4, Math.round(hit.damage * scale * defCfg.defenseMultiplier));

    defender.hp = Math.max(0, defender.hp - finalDamage);
    defender.hitFlashFrames = 6;
    attacker.stats.hits += 1;
    attacker.stats.damageDealt += finalDamage;
    attacker.stats.maxCombo = Math.max(attacker.stats.maxCombo, defender.comboCount);
    attacker.meter = Math.min(100, attacker.meter + hit.meterGain);
    defender.meter = Math.min(100, defender.meter + Math.round(finalDamage * 0.12));

    // Check armor (e.g., AEGIS Counter-Bash absorbs hitstun while taking reduced damage!)
    if (defender.armoredFrames > 0 && defender.hp > 0) {
      this.state.hitstopFrames = Math.max(this.state.hitstopFrames, 3);
      this.state.screenShake = Math.max(this.state.screenShake, 3);
      this.emitEvent({
        tick: this.state.tick,
        type: 'hit',
        attackerSlot: attacker.slot,
        defenderSlot: defender.slot,
        x: impactX,
        y: impactY,
        damage: finalDamage,
        attackKind: hit.kind,
      });
      return;
    }

    const forceKnockdown = hit.causesKnockdown || defender.comboCount >= MAX_COMBO_BEFORE_FORCED_KD || defender.hp <= 0;
    const stunDecay = Math.max(0.6, 1.0 - (defender.comboCount - 1) * 0.1);
    defender.hitstun = Math.max(8, Math.round(hit.hitstun * stunDecay));
    defender.activeAttack = null;
    defender.vx = dir * hit.knockbackX;

    if (forceKnockdown) {
      defender.vy = Math.min(-4.6, hit.knockbackY || -4.8);
      defender.grounded = false;
      this.setAnim(defender, 'knockback');
      defender.comboCount = 0;
      defender.comboTimer = 0;
    } else {
      if (hit.knockbackY < 0) {
        defender.vy = hit.knockbackY;
        defender.grounded = false;
      }
      this.setAnim(defender, 'hit_reaction');
    }

    this.state.hitstopFrames = Math.max(this.state.hitstopFrames, hit.hitstop);
    this.state.screenShake = Math.max(
      this.state.screenShake,
      hit.kind === 'heavy' || hit.kind === 'special' ? 6.5 : 3.0,
    );

    this.emitEvent({
      tick: this.state.tick,
      type: 'hit',
      attackerSlot: attacker.slot,
      defenderSlot: defender.slot,
      x: impactX,
      y: impactY,
      damage: finalDamage,
      attackKind: hit.kind,
    });
  }

  private triggerKoPhase(): void {
    this.state.phase = 'ko_slowmo';
    this.state.phaseTimer = KO_SLOWMO_TICKS;
    this.state.screenShake = 9;
    this.state.projectiles = [];
    const f0 = this.state.fighters[0];
    const f1 = this.state.fighters[1];
    const winnerSlot: 0 | 1 | null = f0.hp <= 0 && f1.hp <= 0 ? null : f0.hp > 0 ? 0 : 1;
    this.emitEvent({
      tick: this.state.tick,
      type: 'ko',
      winnerSlot,
      reason: winnerSlot === null ? 'draw' : 'ko',
    });
  }

  private concludeRound(forcedReason?: 'timeout'): void {
    const f0 = this.state.fighters[0];
    const f1 = this.state.fighters[1];
    let winnerSlot: 0 | 1 | null = null;
    let reason: 'ko' | 'timeout' | 'draw' = forcedReason ?? 'ko';

    if (reason === 'timeout') {
      const pct0 = f0.hp / f0.maxHp;
      const pct1 = f1.hp / f1.maxHp;
      if (Math.abs(pct0 - pct1) < 0.0001) {
        winnerSlot = null;
        reason = 'draw';
      } else {
        winnerSlot = pct0 > pct1 ? 0 : 1;
      }
    } else {
      if (f0.hp <= 0 && f1.hp <= 0) {
        winnerSlot = null;
        reason = 'draw';
      } else {
        winnerSlot = f0.hp > f1.hp ? 0 : 1;
      }
    }

    if (winnerSlot === 0) {
      f0.roundsWon += 1;
      this.setAnim(f0, 'victory');
      this.setAnim(f1, 'defeat');
    } else if (winnerSlot === 1) {
      f1.roundsWon += 1;
      this.setAnim(f1, 'victory');
      this.setAnim(f0, 'defeat');
    } else {
      // Simultaneous KO draw: neither gets the winning round unless both are at match point, in which case play tiebreaker
      this.setAnim(f0, 'defeat');
      this.setAnim(f1, 'defeat');
    }

    this.state.roundResults.push({
      round: this.state.round,
      winnerSlot,
      reason,
      durationTicks: Math.max(1, this.state.tick - this.roundStartTick),
      remainingHp: [f0.hp, f1.hp],
    });

    this.emitEvent({
      tick: this.state.tick,
      type: 'round_end',
      winnerSlot,
      reason,
    });

    const maxRoundsCap = this.state.roundsToWin * 2 + 1;
    if (f0.roundsWon >= this.state.roundsToWin || f1.roundsWon >= this.state.roundsToWin || this.state.round >= maxRoundsCap) {
      this.state.phase = 'match_end';
      this.state.phaseTimer = 0;
      if (f0.roundsWon > f1.roundsWon) this.state.winnerSlot = 0;
      else if (f1.roundsWon > f0.roundsWon) this.state.winnerSlot = 1;
      else this.state.winnerSlot = null;
      this.state.endReason = this.state.winnerSlot === null ? 'draw' : reason;
      this.emitEvent({
        tick: this.state.tick,
        type: 'match_end',
        winnerSlot: this.state.winnerSlot,
        reason: this.state.endReason ?? 'draw',
      });
    } else {
      this.state.phase = 'round_end';
      this.state.phaseTimer = ROUND_END_TICKS;
    }
  }

  private startNextRound(): void {
    this.state.round += 1;
    this.state.roundTimerTicks = this.state.maxRoundTicks;
    this.state.projectiles = [];
    this.state.phase = 'round_banner';
    this.state.phaseTimer = ROUND_BANNER_TICKS;
    this.hitByAttackInstance = [new Set(), new Set()];

    for (let slot = 0 as 0 | 1; slot <= 1; slot = (slot + 1) as 0 | 1) {
      const prev = this.state.fighters[slot];
      const fresh = this.createFighterState(slot, prev.id, prev.nickname, prev.roundsWon);
      // Carry over cumulative match stats and 35% of remaining special meter
      fresh.stats = { ...prev.stats };
      fresh.meter = Math.max(20, Math.round(prev.meter * 0.35));
      fresh.anim = 'idle';
      this.state.fighters[slot] = fresh;
    }

    this.emitEvent({ tick: this.state.tick, type: 'round_start' });
  }

  /** Compact deterministic state hash for replay verification checkpoints. */
  public computeStateHash(): string {
    const f0 = this.state.fighters[0];
    const f1 = this.state.fighters[1];
    const raw = [
      this.state.tick,
      this.state.round,
      this.state.phase,
      Math.round(f0.x * 10),
      Math.round(f0.y * 10),
      f0.hp,
      Math.round(f0.meter),
      f0.anim,
      Math.round(f1.x * 10),
      Math.round(f1.y * 10),
      f1.hp,
      Math.round(f1.meter),
      f1.anim,
      this.state.projectiles.length,
    ].join('|');

    // FNV-1a 32-bit hash
    let h = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
}
