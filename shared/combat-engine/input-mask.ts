import { createEmptyInput, type InputState } from '../types/index.js';

export const INPUT_BITS = {
  LEFT: 1 << 0,
  RIGHT: 1 << 1,
  UP: 1 << 2,
  DOWN: 1 << 3,
  LIGHT: 1 << 4,
  HEAVY: 1 << 5,
  KICK: 1 << 6,
  SPECIAL: 1 << 7,
  BLOCK: 1 << 8,
  DASH: 1 << 9,
  DODGE: 1 << 10,
} as const;

export const VALID_INPUT_MASK = (1 << 11) - 1;

export function encodeInputMask(input: InputState): number {
  let mask = 0;
  if (input.left) mask |= INPUT_BITS.LEFT;
  if (input.right) mask |= INPUT_BITS.RIGHT;
  if (input.up) mask |= INPUT_BITS.UP;
  if (input.down) mask |= INPUT_BITS.DOWN;
  if (input.light) mask |= INPUT_BITS.LIGHT;
  if (input.heavy) mask |= INPUT_BITS.HEAVY;
  if (input.kick) mask |= INPUT_BITS.KICK;
  if (input.special) mask |= INPUT_BITS.SPECIAL;
  if (input.block) mask |= INPUT_BITS.BLOCK;
  if (input.dash) mask |= INPUT_BITS.DASH;
  if (input.dodge) mask |= INPUT_BITS.DODGE;
  return mask;
}

export function decodeInputMask(mask: number): InputState {
  const safe = (mask | 0) & VALID_INPUT_MASK;
  const input = createEmptyInput();
  input.left = (safe & INPUT_BITS.LEFT) !== 0;
  input.right = (safe & INPUT_BITS.RIGHT) !== 0;
  input.up = (safe & INPUT_BITS.UP) !== 0;
  input.down = (safe & INPUT_BITS.DOWN) !== 0;
  input.light = (safe & INPUT_BITS.LIGHT) !== 0;
  input.heavy = (safe & INPUT_BITS.HEAVY) !== 0;
  input.kick = (safe & INPUT_BITS.KICK) !== 0;
  input.special = (safe & INPUT_BITS.SPECIAL) !== 0;
  input.block = (safe & INPUT_BITS.BLOCK) !== 0;
  input.dash = (safe & INPUT_BITS.DASH) !== 0;
  input.dodge = (safe & INPUT_BITS.DODGE) !== 0;
  return input;
}
