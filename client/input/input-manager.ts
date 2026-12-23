import { createEmptyInput, type InputState } from '@shared/types/index.js';

export type ControlAction = keyof InputState;

export type KeyBindings = Record<ControlAction, string>;

export const DEFAULT_P1_BINDINGS: KeyBindings = {
  left: 'KeyA',
  right: 'KeyD',
  up: 'KeyW',
  down: 'KeyS',
  light: 'KeyF',
  heavy: 'KeyG',
  kick: 'KeyC',
  special: 'KeyH',
  block: 'KeyR',
  dash: 'KeyE',
  dodge: 'KeyQ',
};

export const DEFAULT_P2_BINDINGS: KeyBindings = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  light: 'KeyJ',
  heavy: 'KeyK',
  kick: 'KeyM',
  special: 'KeyL',
  block: 'KeyI',
  dash: 'KeyU',
  dodge: 'KeyO',
};

const STORAGE_KEY_P1 = 'pf_keys_p1';
const STORAGE_KEY_P2 = 'pf_keys_p2';

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  return code;
}

export class InputManager {
  private heldKeys = new Set<string>();
  private touchState: InputState = createEmptyInput();
  private p1Bindings: KeyBindings;
  private p2Bindings: KeyBindings;
  private activeRebind: { slot: 0 | 1; action: ControlAction; cb: (code: string) => void } | null = null;
  private pauseCallback: (() => void) | null = null;

  constructor() {
    this.p1Bindings = this.loadBindings(STORAGE_KEY_P1, DEFAULT_P1_BINDINGS);
    this.p2Bindings = this.loadBindings(STORAGE_KEY_P2, DEFAULT_P2_BINDINGS);
    this.attachWindowListeners();
  }

  private loadBindings(key: string, fallback: KeyBindings): KeyBindings {
    if (typeof localStorage === 'undefined') return { ...fallback };
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return { ...fallback };
      const parsed = JSON.parse(raw) as Partial<KeyBindings>;
      return { ...fallback, ...parsed };
    } catch {
      return { ...fallback };
    }
  }

  public getBindings(slot: 0 | 1): KeyBindings {
    return slot === 0 ? { ...this.p1Bindings } : { ...this.p2Bindings };
  }

  public setBinding(slot: 0 | 1, action: ControlAction, code: string): void {
    const target = slot === 0 ? this.p1Bindings : this.p2Bindings;
    target[action] = code;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(slot === 0 ? STORAGE_KEY_P1 : STORAGE_KEY_P2, JSON.stringify(target));
    }
  }

  public resetBindings(): void {
    this.p1Bindings = { ...DEFAULT_P1_BINDINGS };
    this.p2Bindings = { ...DEFAULT_P2_BINDINGS };
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY_P1);
      localStorage.removeItem(STORAGE_KEY_P2);
    }
  }

  public startRebind(slot: 0 | 1, action: ControlAction, cb: (code: string) => void): void {
    this.activeRebind = { slot, action, cb };
  }

  public cancelRebind(): void {
    this.activeRebind = null;
  }

  public setPauseCallback(cb: (() => void) | null): void {
    this.pauseCallback = cb;
  }

  public setTouchAction(action: ControlAction, pressed: boolean): void {
    this.touchState[action] = pressed;
  }

  public clearAll(): void {
    this.heldKeys.clear();
    this.touchState = createEmptyInput();
  }

  /** Read merged Keyboard + Touch (for P1/LAN) + Gamepad state for slot 0 or 1. */
  public pollInput(slot: 0 | 1, includeTouch = slot === 0): InputState {
    const out = createEmptyInput();
    const bind = slot === 0 ? this.p1Bindings : this.p2Bindings;

    (Object.keys(out) as ControlAction[]).forEach((act) => {
      if (this.heldKeys.has(bind[act])) {
        out[act] = true;
      }
      if (includeTouch && this.touchState[act]) {
        out[act] = true;
      }
    });

    // Optional Gamepad API support (never required)
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      const pad = pads?.[slot];
      if (pad && pad.connected) {
        const axX = pad.axes[0] ?? 0;
        const axY = pad.axes[1] ?? 0;
        if (axX < -0.35 || pad.buttons[14]?.pressed) out.left = true;
        if (axX > 0.35 || pad.buttons[15]?.pressed) out.right = true;
        if (axY < -0.45 || pad.buttons[12]?.pressed) out.up = true;
        if (axY > 0.45 || pad.buttons[13]?.pressed) out.down = true;
        if (pad.buttons[0]?.pressed) out.light = true;     // A / Cross
        if (pad.buttons[2]?.pressed) out.kick = true;      // X / Square
        if (pad.buttons[1]?.pressed) out.heavy = true;     // B / Circle
        if (pad.buttons[3]?.pressed) out.special = true;   // Y / Triangle
        if (pad.buttons[4]?.pressed || pad.buttons[6]?.pressed) out.block = true; // LB / LT
        if (pad.buttons[5]?.pressed) out.dash = true;      // RB
        if (pad.buttons[7]?.pressed) out.dodge = true;     // RT
      }
    }

    return out;
  }

  private attachWindowListeners(): void {
    if (typeof window === 'undefined') return;

    const PREVENT_SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      const inTextInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if (this.activeRebind) {
        e.preventDefault();
        const { slot, action, cb } = this.activeRebind;
        this.activeRebind = null;
        if (e.code !== 'Escape') {
          this.setBinding(slot, action, e.code);
          cb(e.code);
        } else {
          cb(this.getBindings(slot)[action]);
        }
        return;
      }

      if (inTextInput) return;

      if (e.code === 'Escape' && this.pauseCallback) {
        e.preventDefault();
        this.pauseCallback();
        return;
      }

      if (PREVENT_SCROLL_KEYS.has(e.code)) {
        e.preventDefault();
      }
      this.heldKeys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.heldKeys.delete(e.code);
    });

    // Critical: prevent stuck keys when browser tab/window loses focus!
    window.addEventListener('blur', () => this.clearAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearAll();
    });
  }
}
