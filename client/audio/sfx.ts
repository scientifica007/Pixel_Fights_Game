import type { CombatEvent } from '@shared/types/index.js';

/**
 * Pure Web Audio API 16-bit arcade sound effects synthesizer.
 * Zero external files, zero licensing ambiguity, instant playback.
 * Strictly NO background music (per project specification).
 */
export class SfxEngine {
  private ctx: AudioContext | null = null;
  private volume = 0.65;
  private muted = false;

  constructor() {
    if (typeof localStorage !== 'undefined') {
      const vol = Number(localStorage.getItem('pf_sfx_vol'));
      if (Number.isFinite(vol) && vol >= 0 && vol <= 1) this.volume = vol;
      this.muted = localStorage.getItem('pf_sfx_mute') === '1';
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('pf_sfx_vol', String(this.volume));
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('pf_sfx_mute', m ? '1' : '0');
    }
  }

  public playCombatEvent(ev: CombatEvent): void {
    switch (ev.type) {
      case 'hit':
        if (ev.attackKind === 'heavy' || ev.attackKind === 'special') this.playHeavyHit();
        else if (ev.attackKind === 'kick') this.playKickHit();
        else this.playPunchHit();
        break;
      case 'block':
        this.playBlock();
        break;
      case 'parry':
        this.playParry();
        break;
      case 'jump':
        this.playJump();
        break;
      case 'dash':
      case 'dodge':
        this.playWhoosh();
        break;
      case 'special':
        this.playSpecial();
        break;
      case 'round_start':
        this.playRoundStart();
        break;
      case 'ko':
        this.playKo();
        break;
      case 'match_end':
        this.playVictory();
        break;
      default:
        break;
    }
  }

  public playUiClick(): void {
    this.tone(520, 680, 0.055, 'square', 0.16);
  }

  public playUiConfirm(): void {
    this.tone(440, 880, 0.09, 'square', 0.2);
  }

  public playPunchHit(): void {
    this.noiseBurst(0.075, 1100, 0.34);
    this.tone(210, 75, 0.08, 'triangle', 0.35);
  }

  public playKickHit(): void {
    this.noiseBurst(0.095, 850, 0.38);
    this.tone(175, 58, 0.11, 'sawtooth', 0.32);
  }

  public playHeavyHit(): void {
    this.noiseBurst(0.15, 620, 0.5);
    this.tone(150, 42, 0.18, 'sawtooth', 0.45);
  }

  public playBlock(): void {
    this.tone(540, 290, 0.075, 'square', 0.24);
    this.noiseBurst(0.05, 1800, 0.18);
  }

  public playParry(): void {
    this.tone(880, 1480, 0.12, 'triangle', 0.32);
    this.tone(1320, 1760, 0.16, 'sine', 0.25, 0.04);
  }

  public playJump(): void {
    this.tone(240, 520, 0.10, 'triangle', 0.18);
  }

  public playWhoosh(): void {
    this.noiseBurst(0.09, 1400, 0.18);
  }

  public playSpecial(): void {
    this.tone(260, 780, 0.16, 'sawtooth', 0.26);
    this.tone(520, 1040, 0.20, 'square', 0.22, 0.07);
    this.noiseBurst(0.16, 1500, 0.22);
  }

  public playRoundStart(): void {
    this.tone(330, 330, 0.09, 'square', 0.22, 0);
    this.tone(440, 440, 0.09, 'square', 0.22, 0.11);
    this.tone(660, 660, 0.18, 'square', 0.26, 0.22);
  }

  public playKo(): void {
    this.noiseBurst(0.28, 420, 0.52);
    this.tone(180, 38, 0.36, 'sawtooth', 0.44);
  }

  public playVictory(): void {
    const notes = [440, 554, 659, 880];
    notes.forEach((n, i) => {
      this.tone(n, n, i === 3 ? 0.28 : 0.10, 'square', 0.20, i * 0.10);
    });
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
    delay = 0,
  ): void {
    if (this.muted || this.volume <= 0 || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    const peak = Math.max(0.001, gainPeak * this.volume);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  private noiseBurst(duration: number, filterFreq: number, gainPeak: number): void {
    if (this.muted || this.volume <= 0 || !this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(sampleRate * duration));
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(Math.max(0.001, gainPeak * this.volume), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
  }
}
