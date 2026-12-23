export type FighterId = 'atlas' | 'kage' | 'zephyr' | 'ignis' | 'aegis' | 'fenrir';

export type ArenaId = 'neon_city' | 'desert_fortress' | 'ancient_forest' | 'frozen_summit';

export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert';

export type GameMode = 'single' | 'local_versus' | 'lan' | 'training' | 'spectator' | 'replay';

export type Locale = 'en' | 'ar' | 'fr';

export type FighterAnimation =
  | 'intro'
  | 'idle'
  | 'walk_forward'
  | 'walk_backward'
  | 'dash'
  | 'jump'
  | 'fall'
  | 'crouch'
  | 'light_attack'
  | 'heavy_attack'
  | 'kick'
  | 'special_attack'
  | 'block'
  | 'dodge'
  | 'hit_reaction'
  | 'knockback'
  | 'knockdown'
  | 'recovery'
  | 'victory'
  | 'defeat';

export type AttackKind = 'light' | 'heavy' | 'kick' | 'special';

export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  light: boolean;
  heavy: boolean;
  kick: boolean;
  special: boolean;
  block: boolean;
  dash: boolean;
  dodge: boolean;
}

export function createEmptyInput(): InputState {
  return {
    left: false,
    right: false,
    up: false,
    down: false,
    light: false,
    heavy: false,
    kick: false,
    special: false,
    block: false,
    dash: false,
    dodge: false,
  };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AttackFrameData {
  kind: AttackKind;
  startup: number;      // frames before hitbox activates
  active: number;       // frames hitbox is live
  recovery: number;     // frames after active before actionable
  damage: number;
  chipDamage: number;
  knockbackX: number;
  knockbackY: number;
  hitstun: number;
  blockstun: number;
  hitstop: number;
  range: number;        // horizontal reach beyond body center
  height: number;       // hitbox height
  offsetY: number;      // vertical offset above feet
  causesKnockdown: boolean;
  meterGain: number;
  meterCost: number;
  cooldown: number;
  multiHit?: number;    // optional number of hits during active frames
}

export type SpecialBehavior =
  | 'shockwave_projectile'
  | 'shadow_blink_strike'
  | 'tempest_cyclone'
  | 'blaze_fireball'
  | 'aegis_counter_bash'
  | 'feral_frenzy_rush';

export interface FighterConfig {
  id: FighterId;
  name: string;
  titleKey: string;
  loreKey: string;
  archetype: 'heavy' | 'assassin' | 'aerial' | 'flame' | 'defender' | 'rushdown';
  palette: {
    primary: string;
    secondary: string;
    accent: string;
  };
  maxHp: number;
  walkSpeed: number;
  backWalkSpeed: number;
  dashSpeed: number;
  jumpVelocity: number;
  gravity: number;
  defenseMultiplier: number; // < 1 takes less damage, > 1 takes more
  width: number;
  height: number;
  crouchHeight: number;
  specialNameKey: string;
  specialBehavior: SpecialBehavior;
  ratings: {
    power: number;    // 1..10
    speed: number;    // 1..10
    defense: number;  // 1..10
    range: number;    // 1..10
    special: number;  // 1..10
  };
  attacks: Record<AttackKind, AttackFrameData>;
}

export interface FighterState {
  slot: 0 | 1;
  id: FighterId;
  nickname: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  crouching: boolean;
  hp: number;
  maxHp: number;
  meter: number; // 0..100
  anim: FighterAnimation;
  animFrame: number;
  animTick: number;
  stateTimer: number;
  hitstun: number;
  blockstun: number;
  invulnFrames: number;
  armoredFrames: number;
  blockHoldFrames: number;
  dashTimer: number;
  dashCooldown: number;
  dodgeCooldown: number;
  attackCooldown: number;
  activeAttack: AttackKind | null;
  attackFrame: number;
  attackInstanceId: number;
  attackHitsLanded: number;
  comboCount: number;
  comboTimer: number;
  roundsWon: number;
  hitFlashFrames: number;
  parryFlashFrames: number;
  bufferedAttack: AttackKind | null;
  bufferTimer: number;
  // Stats tracked per match for diagnostics
  stats: {
    attacks: number;
    hits: number;
    blocks: number;
    parries: number;
    specials: number;
    maxCombo: number;
    damageDealt: number;
  };
}

export interface ProjectileState {
  id: number;
  ownerSlot: 0 | 1;
  fighterId: FighterId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  chipDamage: number;
  knockbackX: number;
  knockbackY: number;
  hitstun: number;
  ttl: number;
  color: string;
  coreColor: string;
  style: 'shockwave' | 'fireball' | 'cyclone';
  active: boolean;
}

export type MatchPhase =
  | 'intro'
  | 'round_banner'
  | 'fighting'
  | 'ko_slowmo'
  | 'round_end'
  | 'match_end';

export interface CombatEvent {
  tick: number;
  type:
    | 'hit'
    | 'block'
    | 'parry'
    | 'knockdown'
    | 'special'
    | 'jump'
    | 'dash'
    | 'dodge'
    | 'round_start'
    | 'round_end'
    | 'ko'
    | 'match_end';
  attackerSlot?: 0 | 1;
  defenderSlot?: 0 | 1;
  x?: number;
  y?: number;
  damage?: number;
  attackKind?: AttackKind;
  winnerSlot?: 0 | 1 | null;
  reason?: 'ko' | 'timeout' | 'draw' | 'forfeit' | 'disconnect' | 'admin_terminated';
}

export interface MatchConfig {
  matchId: string;
  seed: number;
  arenaId: ArenaId;
  fighters: [FighterId, FighterId];
  nicknames: [string, string];
  roundTimeSeconds: number;
  roundsToWin: number;
  trainingMode?: boolean;
}

export interface RoundResult {
  round: number;
  winnerSlot: 0 | 1 | null; // null = draw
  reason: 'ko' | 'timeout' | 'draw' | 'forfeit' | 'disconnect' | 'admin_terminated';
  durationTicks: number;
  remainingHp: [number, number];
}

export interface MatchState {
  matchId: string;
  seed: number;
  tick: number;
  arenaId: ArenaId;
  phase: MatchPhase;
  phaseTimer: number;
  round: number;
  roundsToWin: number;
  roundTimerTicks: number;
  maxRoundTicks: number;
  hitstopFrames: number;
  screenShake: number;
  trainingMode: boolean;
  fighters: [FighterState, FighterState];
  projectiles: ProjectileState[];
  roundResults: RoundResult[];
  winnerSlot: 0 | 1 | null;
  endReason: 'ko' | 'timeout' | 'draw' | 'forfeit' | 'disconnect' | 'admin_terminated' | null;
  recentEvents: CombatEvent[];
}

export interface ReplayInputFrame {
  tick: number;
  slot: 0 | 1;
  mask: number; // compact bitmask of InputState
}

export interface ReplayCheckpoint {
  tick: number;
  round: number;
  phase: MatchPhase;
  hp: [number, number];
  x: [number, number];
  hash: string;
}

export interface ReplayData {
  formatVersion: string;
  engineVersion: string;
  recordedAt: string;
  matchId: string;
  config: MatchConfig;
  durationTicks: number;
  inputs: ReplayInputFrame[];
  checkpoints: ReplayCheckpoint[];
  events: CombatEvent[];
  roundResults: RoundResult[];
  winnerSlot: 0 | 1 | null;
  endReason: MatchState['endReason'];
}

export interface DiagnosticsReport {
  appVersion: string;
  buildId: string;
  generatedAt: string;
  environment: {
    userAgent: string;
    platform: string;
    viewport: string;
    deployTarget: 'lan' | 'pages';
  };
  match?: {
    gameMode: GameMode;
    matchId: string;
    fighters: [FighterId, FighterId];
    arenaId: ArenaId;
    durationSeconds: number;
    winnerSlot: 0 | 1 | null;
    endReason: MatchState['endReason'];
    fighterStats: [FighterState['stats'], FighterState['stats']];
  };
  performance: {
    avgFps: number;
    frameTimeMsAvg: number;
    frameTimeMsP95: number;
    assetLoadTimeMs: number;
    latencyMsAvg: number;
    latencyMsMax: number;
    syncCorrections: number;
  };
  errors: Array<{ time: string; source: string; message: string }>;
}

export const ENGINE_VERSION = '1.0.0';
export const REPLAY_FORMAT_VERSION = '1.0';
export const TICK_RATE = 60;
export const STAGE_WIDTH = 480;
export const STAGE_HEIGHT = 270;
export const STAGE_LEFT = 32;
export const STAGE_RIGHT = 448;
export const GROUND_Y = 242;
