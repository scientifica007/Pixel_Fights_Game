import { ARENAS } from '@shared/arenas/arenas.js';
import { getFighterConfig } from '@shared/characters/roster.js';
import {
  GROUND_Y,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  TICK_RATE,
  type CombatEvent,
  type FighterState,
  type MatchState,
  type ProjectileState,
} from '@shared/types/index.js';
import type { LoadedAssets } from './assets.js';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
}

interface AmbientDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
}

export interface RenderOptions {
  reducedMotion?: boolean;
  showHitboxes?: boolean;
  compactHud?: boolean; // used in Multi-Match 2x2 thumbnail view
  bannerOverride?: string;
}

export class FightRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly assets: LoadedAssets;
  private particles: Particle[] = [];
  private ambientDrops: AmbientDrop[] = [];
  private trailingHp: [number, number] = [1, 1];
  private lastEventTick = -1;
  private parryCalloutTimer = 0;
  private parryCalloutSlot: 0 | 1 = 0;
  private flashCanvas: HTMLCanvasElement;
  private flashCtx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement, assets: LoadedAssets) {
    canvas.width = STAGE_WIDTH;
    canvas.height = STAGE_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.assets = assets;

    // Reusable offscreen 96x96 canvas for clean hit-flash tinting
    this.flashCanvas = document.createElement('canvas');
    this.flashCanvas.width = assets.spriteMeta.frameWidth;
    this.flashCanvas.height = assets.spriteMeta.frameHeight;
    const fctx = this.flashCanvas.getContext('2d');
    if (!fctx) throw new Error('Unable to create sprite flash context');
    this.flashCtx = fctx;
    this.flashCtx.imageSmoothingEnabled = false;

    this.initAmbientDrops();
  }

  private initAmbientDrops(): void {
    this.ambientDrops = [];
    for (let i = 0; i < 36; i++) {
      this.ambientDrops.push({
        x: (i * 47) % STAGE_WIDTH,
        y: (i * 29) % STAGE_HEIGHT,
        vx: -0.4 - (i % 4) * 0.25,
        vy: 0.9 + (i % 5) * 0.45,
        size: i % 3 === 0 ? 2 : 1,
        alpha: 0.28 + (i % 4) * 0.14,
      });
    }
  }

  public spawnEvents(events: CombatEvent[], tick: number): void {
    if (tick === this.lastEventTick || events.length === 0) return;
    this.lastEventTick = tick;

    for (const ev of events) {
      if (ev.type === 'hit' && ev.x !== undefined && ev.y !== undefined) {
        const heavy = ev.attackKind === 'heavy' || ev.attackKind === 'special';
        this.spawnBurst(ev.x, ev.y, heavy ? 16 : 9, heavy ? '#ffdd55' : '#ffffff', heavy ? '#ff5522' : '#77e8ff');
      } else if (ev.type === 'block' && ev.x !== undefined && ev.y !== undefined) {
        this.spawnBurst(ev.x, ev.y, 8, '#9beeff', '#3898ff');
      } else if (ev.type === 'parry' && ev.x !== undefined && ev.y !== undefined) {
        this.spawnBurst(ev.x, ev.y, 18, '#fff7a8', '#ffbb22');
        this.parryCalloutTimer = 42;
        this.parryCalloutSlot = ev.defenderSlot ?? 0;
      } else if (ev.type === 'knockdown' && ev.x !== undefined && ev.y !== undefined) {
        this.spawnBurst(ev.x, ev.y - 3, 10, '#d8ccb8', '#988878');
      } else if (ev.type === 'special' && ev.x !== undefined && ev.y !== undefined) {
        this.spawnBurst(ev.x, ev.y, 14, '#ffffff', '#66f0ff');
      }
    }
  }

  private spawnBurst(x: number, y: number, count: number, colorA: string, colorB: string): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = 1.4 + Math.random() * 3.6;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.8,
        size: Math.random() > 0.45 ? 2 : 3,
        color: i % 2 === 0 ? colorA : colorB,
        life: 14 + Math.floor(Math.random() * 14),
        maxLife: 28,
        gravity: 0.12,
      });
    }
    if (this.particles.length > 160) {
      this.particles.splice(0, this.particles.length - 160);
    }
  }

  public render(state: MatchState, opts: RenderOptions = {}): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    this.spawnEvents(state.recentEvents, state.tick);

    // Update trailing health bars smoothly
    for (let i = 0 as 0 | 1; i <= 1; i = (i + 1) as 0 | 1) {
      const pct = Math.max(0, state.fighters[i].hp / state.fighters[i].maxHp);
      if (this.trailingHp[i] > pct) {
        this.trailingHp[i] = Math.max(pct, this.trailingHp[i] - 0.012);
      } else {
        this.trailingHp[i] = pct;
      }
    }
    if (this.parryCalloutTimer > 0) this.parryCalloutTimer -= 1;

    // Camera parallax & moderate screen shake (respects Reduced Motion!)
    const midX = (state.fighters[0].x + state.fighters[1].x) * 0.5;
    const parallaxX = Math.round(((midX - STAGE_WIDTH * 0.5) / STAGE_WIDTH) * -14);
    const shakeScale = opts.reducedMotion ? 0 : state.screenShake;
    const shakeX = shakeScale > 0.2 ? Math.round((Math.random() - 0.5) * shakeScale * 1.6) : 0;
    const shakeY = shakeScale > 0.2 ? Math.round((Math.random() - 0.5) * shakeScale * 1.2) : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 1. Arena Background with subtle parallax zoom
    const arenaImg = this.assets.arenas[state.arenaId];
    const arenaCfg = ARENAS[state.arenaId];
    if (arenaImg) {
      ctx.drawImage(arenaImg, parallaxX - 10, -4, STAGE_WIDTH + 20, STAGE_HEIGHT + 8);
    } else {
      ctx.fillStyle = '#121628';
      ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    // Dynamic ambient lighting tint & weather parallax layer
    ctx.fillStyle = arenaCfg.ambientTint;
    ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    this.drawAmbientWeather(state, opts.reducedMotion);

    // Subtle floor contrast band so fighters pop sharply on every arena & phone screen
    const floorGrad = ctx.createLinearGradient(0, GROUND_Y - 14, 0, STAGE_HEIGHT);
    floorGrad.addColorStop(0, 'rgba(0,0,0,0)');
    floorGrad.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, GROUND_Y - 14, STAGE_WIDTH, STAGE_HEIGHT - (GROUND_Y - 14));

    // 2. Ground shadows under both fighters
    for (const f of state.fighters) {
      const heightAbove = Math.max(0, GROUND_Y - f.y);
      const scale = Math.max(0.45, 1 - heightAbove / 140);
      ctx.fillStyle = arenaCfg.floorShadowColor;
      ctx.beginPath();
      ctx.ellipse(Math.round(f.x), GROUND_Y + 2, 22 * scale, 5 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Draw fighters (attacker drawn on top!)
    const drawOrder: [FighterState, FighterState] =
      state.fighters[0].activeAttack && !state.fighters[1].activeAttack
        ? [state.fighters[1], state.fighters[0]]
        : [state.fighters[0], state.fighters[1]];

    for (const f of drawOrder) {
      this.drawFighter(f, state.tick);
    }

    // 4. Draw projectiles
    for (const p of state.projectiles) {
      this.drawProjectile(p, state.tick);
    }

    // 5. Update & draw pixel particles
    this.updateAndDrawParticles();

    // 6. Optional Training Mode Hitbox / Hurtbox overlay
    if (opts.showHitboxes) {
      this.drawDebugBoxes(state);
    }

    ctx.restore();

    // 7. Crisp Arcade Fight HUD (not shaken!)
    this.drawHud(state, opts);
  }

  private drawAmbientWeather(state: MatchState, reducedMotion?: boolean): void {
    const ctx = this.ctx;
    const weather = ARENAS[state.arenaId].weather;
    const speedMult = reducedMotion ? 0.25 : 1.0;

    for (const d of this.ambientDrops) {
      if (weather === 'neon_rain') {
        d.y += d.vy * 2.6 * speedMult;
        d.x += -0.4 * speedMult;
        if (d.y > STAGE_HEIGHT) {
          d.y = -6;
          d.x = (d.x + 83) % STAGE_WIDTH;
        }
        ctx.fillStyle = `rgba(110, 232, 255, ${d.alpha * 0.65})`;
        ctx.fillRect(Math.round(d.x), Math.round(d.y), 1, 6);
      } else if (weather === 'desert_dust') {
        d.x += d.vx * 2.8 * speedMult;
        d.y += Math.sin(state.tick * 0.04 + d.x * 0.05) * 0.25 * speedMult;
        if (d.x < 0) d.x = STAGE_WIDTH;
        ctx.fillStyle = `rgba(255, 212, 138, ${d.alpha * 0.7})`;
        ctx.fillRect(Math.round(d.x), Math.round(d.y), d.size + 1, 1);
      } else if (weather === 'forest_leaves') {
        d.x += (Math.sin(state.tick * 0.03 + d.y * 0.04) * 0.6 - 0.3) * speedMult;
        d.y += d.vy * 0.55 * speedMult;
        if (d.y > STAGE_HEIGHT) {
          d.y = -4;
          d.x = (d.x + 67) % STAGE_WIDTH;
        }
        ctx.fillStyle = `rgba(148, 255, 168, ${d.alpha * 0.85})`;
        ctx.fillRect(Math.round(d.x), Math.round(d.y), 2, 2);
      } else {
        // summit_snow
        d.x += (Math.sin(state.tick * 0.025 + d.y * 0.05) * 0.45 - 0.45) * speedMult;
        d.y += d.vy * 0.75 * speedMult;
        if (d.y > STAGE_HEIGHT) {
          d.y = -4;
          d.x = (d.x + 53) % STAGE_WIDTH;
        }
        if (d.x < 0) d.x = STAGE_WIDTH;
        ctx.fillStyle = `rgba(232, 248, 255, ${d.alpha * 0.95})`;
        ctx.fillRect(Math.round(d.x), Math.round(d.y), d.size, d.size);
      }
    }
  }

  private drawFighter(f: FighterState, tick: number): void {
    const ctx = this.ctx;
    const sheet = this.assets.sprites[f.id];
    const meta = this.assets.spriteMeta;
    const animInfo = meta.animations[f.anim] ?? meta.animations.idle;
    const frameOffset = Math.min(animInfo.count - 1, Math.max(0, f.animFrame));
    const frameIndex = animInfo.start + frameOffset;
    const sx = (frameIndex % meta.cols) * meta.frameWidth;
    const sy = Math.floor(frameIndex / meta.cols) * meta.frameHeight;

    const drawW = meta.frameWidth;
    const drawH = meta.frameHeight;
    const anchorX = Math.round(f.x);
    const anchorY = Math.round(f.y);

    // Dodge / Special shadow afterimage ghost
    if (f.anim === 'dodge' || f.anim === 'dash' || f.anim === 'special_attack') {
      ctx.save();
      ctx.globalAlpha = 0.3;
      ctx.translate(anchorX - f.facing * 12, anchorY);
      ctx.scale(f.facing, 1);
      ctx.drawImage(sheet, sx, sy, drawW, drawH, -drawW / 2, -meta.groundY, drawW, drawH);
      ctx.restore();
    }

    // Armored / Parry energy aura behind fighter
    if (f.armoredFrames > 0 || f.parryFlashFrames > 0) {
      ctx.save();
      ctx.strokeStyle = f.parryFlashFrames > 0 ? '#ffe46b' : '#58d8ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(anchorX, anchorY - 40, 26, 42, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Wakeup invulnerability gentle pulse
    const alpha = f.invulnFrames > 0 && f.anim !== 'dodge' && tick % 4 < 2 ? 0.65 : 1.0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(anchorX, anchorY);
    ctx.scale(f.facing, 1);

    if (f.hitFlashFrames > 0 && f.hitFlashFrames % 2 === 0) {
      // Crisp white arcade hit-flash silhouette
      const fctx = this.flashCtx;
      fctx.clearRect(0, 0, drawW, drawH);
      fctx.globalCompositeOperation = 'source-over';
      fctx.drawImage(sheet, sx, sy, drawW, drawH, 0, 0, drawW, drawH);
      fctx.globalCompositeOperation = 'source-atop';
      fctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      fctx.fillRect(0, 0, drawW, drawH);
      fctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(this.flashCanvas, -drawW / 2, -meta.groundY, drawW, drawH);
    } else {
      ctx.drawImage(sheet, sx, sy, drawW, drawH, -drawW / 2, -meta.groundY, drawW, drawH);
    }

    ctx.restore();

    // Subtle P1 / P2 indicator chevron above fighter head when identical characters fight
    ctx.fillStyle = f.slot === 0 ? '#48d4ff' : '#ff5872';
    const markerY = Math.round(f.y - 84);
    ctx.fillRect(anchorX - 3, markerY, 6, 2);
    ctx.fillRect(anchorX - 1, markerY + 2, 2, 2);
  }

  private drawProjectile(p: ProjectileState, tick: number): void {
    const ctx = this.ctx;
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    const pulse = Math.sin(tick * 0.4) * 2;

    ctx.save();
    if (p.style === 'shockwave') {
      // Ground kinetic shockwave crest
      ctx.fillStyle = p.color;
      ctx.fillRect(x - 14, y - 14 - pulse, 28, 16 + pulse);
      ctx.fillStyle = p.coreColor;
      ctx.fillRect(x - 9, y - 10, 18, 10);
      ctx.fillStyle = '#0e1e36';
      ctx.fillRect(x - 15, y + 2, 30, 3);
    } else if (p.style === 'fireball') {
      // Blazing fireball with pixel flame tail
      const dir = Math.sign(p.vx) || 1;
      ctx.fillStyle = '#ff3814';
      ctx.fillRect(x - dir * 18, y - 7, 16, 14);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(x, y, p.radius + pulse * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = p.coreColor;
      ctx.beginPath();
      ctx.arc(x + dir * 2, y, p.radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Spinning emerald tempest cyclone
      for (let i = 0; i < 4; i++) {
        const w = 10 + i * 5 + Math.sin(tick * 0.5 + i) * 3;
        ctx.fillStyle = i % 2 === 0 ? p.color : p.coreColor;
        ctx.fillRect(Math.round(x - w * 0.5), y + 12 - i * 8, Math.round(w), 4);
      }
    }
    ctx.restore();
  }

  private updateAndDrawParticles(): void {
    const ctx = this.ctx;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.vy += pt.gravity;
      pt.life -= 1;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(0.15, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;
  }

  private drawDebugBoxes(state: MatchState): void {
    const ctx = this.ctx;
    for (const f of state.fighters) {
      const cfg = getFighterConfig(f.id);
      const h = f.crouching ? cfg.crouchHeight : f.anim === 'knockdown' ? 18 : cfg.height;
      // Hurtbox (green)
      ctx.strokeStyle = '#3cff7e';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(f.x - cfg.width * 0.5), Math.round(f.y - h), cfg.width, h);

      // Active hitbox (red)
      if (f.activeAttack) {
        const atk = cfg.attacks[f.activeAttack];
        if (f.attackFrame >= atk.startup && f.attackFrame < atk.startup + atk.active) {
          const rx = f.facing === 1 ? f.x + 4 : f.x - 4 - atk.range;
          ctx.fillStyle = 'rgba(255, 48, 64, 0.35)';
          ctx.fillRect(Math.round(rx), Math.round(f.y - atk.offsetY - atk.height * 0.5), atk.range, atk.height);
          ctx.strokeStyle = '#ff3040';
          ctx.strokeRect(Math.round(rx), Math.round(f.y - atk.offsetY - atk.height * 0.5), atk.range, atk.height);
        }
      }
    }
  }

  private drawHud(state: MatchState, opts: RenderOptions): void {
    const ctx = this.ctx;
    const f0 = state.fighters[0];
    const f1 = state.fighters[1];
    const compact = Boolean(opts.compactHud);

    // Top HUD backing bar
    ctx.fillStyle = 'rgba(10, 12, 22, 0.72)';
    ctx.fillRect(0, 0, STAGE_WIDTH, compact ? 34 : 44);

    // Portraits
    if (!compact) {
      this.drawPortraitFrame(6, 5, 32, f0, '#48d4ff');
      this.drawPortraitFrame(STAGE_WIDTH - 38, 5, 32, f1, '#ff5872');
    }

    const barStart = compact ? 8 : 42;
    const barW = compact ? 196 : 168;
    const barH = compact ? 10 : 12;
    const barY = compact ? 11 : 15;

    // P1 Health Bar (drains toward center)
    this.drawHealthBar(barStart, barY, barW, barH, f0.hp / f0.maxHp, this.trailingHp[0], true);
    // P2 Health Bar (drains toward center)
    this.drawHealthBar(STAGE_WIDTH - barStart - barW, barY, barW, barH, f1.hp / f1.maxHp, this.trailingHp[1], false);

    // Special Meter Bars
    const mY = barY + barH + 3;
    const mW = Math.round(barW * 0.72);
    this.drawMeterBar(barStart, mY, mW, 5, f0.meter / 100, true, state.tick);
    this.drawMeterBar(STAGE_WIDTH - barStart - mW, mY, mW, 5, f1.meter / 100, false, state.tick);

    // Fighter & Player Nicknames
    ctx.font = compact ? 'bold 8px monospace' : 'bold 9px monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e8f4ff';
    const label0 = f0.nickname.toUpperCase() === f0.id.toUpperCase() ? f0.id.toUpperCase() : `${f0.nickname} (${f0.id.toUpperCase()})`;
    ctx.fillText(label0.slice(0, 22), barStart, 3);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffe8ee';
    const label1 = f1.nickname.toUpperCase() === f1.id.toUpperCase() ? f1.id.toUpperCase() : `${f1.nickname} (${f1.id.toUpperCase()})`;
    ctx.fillText(label1.slice(0, 22), STAGE_WIDTH - barStart, 3);

    // Round Win Orbs
    for (let r = 0; r < state.roundsToWin; r++) {
      this.drawRoundOrb(STAGE_WIDTH / 2 - 28 - r * 11, mY + 2, f0.roundsWon > r, '#48d4ff');
      this.drawRoundOrb(STAGE_WIDTH / 2 + 28 + r * 11, mY + 2, f1.roundsWon > r, '#ff5872');
    }

    // Center Arcade Timer
    const secs = state.trainingMode ? 99 : Math.ceil(state.roundTimerTicks / TICK_RATE);
    ctx.fillStyle = '#12182b';
    ctx.fillRect(STAGE_WIDTH / 2 - 19, 4, 38, compact ? 24 : 30);
    ctx.strokeStyle = '#f2c14e';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(STAGE_WIDTH / 2 - 19, 4, 38, compact ? 24 : 30);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = compact ? 'bold 14px monospace' : 'bold 17px monospace';
    ctx.fillStyle = secs <= 10 && !state.trainingMode ? '#ff5555' : '#ffea88';
    ctx.fillText(state.trainingMode ? '∞' : String(secs).padStart(2, '0'), STAGE_WIDTH / 2, compact ? 16 : 19);

    // Combo Callouts
    if (f1.comboCount >= 2) {
      this.drawComboBadge(18, 62, f1.comboCount, '#48d4ff', 'left');
    }
    if (f0.comboCount >= 2) {
      this.drawComboBadge(STAGE_WIDTH - 18, 62, f0.comboCount, '#ff5872', 'right');
    }

    // Parry Callout
    if (this.parryCalloutTimer > 0) {
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = this.parryCalloutSlot === 0 ? 'left' : 'right';
      ctx.fillStyle = '#ffe96b';
      ctx.fillText('★ PERFECT PARRY!', this.parryCalloutSlot === 0 ? 18 : STAGE_WIDTH - 18, 84);
    }

    // Center Phase Banners (ROUND X, FIGHT!, K.O.!, VICTORY)
    let banner = opts.bannerOverride ?? '';
    let subBanner = '';
    if (!banner) {
      if (state.phase === 'round_banner') {
        banner = state.phaseTimer > 22 ? `ROUND ${state.round}` : 'FIGHT!';
      } else if (state.phase === 'ko_slowmo') {
        banner = f0.hp <= 0 && f1.hp <= 0 ? 'DOUBLE K.O.!' : 'K.O.!';
      } else if (state.phase === 'round_end') {
        const last = state.roundResults[state.roundResults.length - 1];
        if (last) {
          if (last.reason === 'timeout') subBanner = 'TIME UP';
          banner =
            last.winnerSlot === null
              ? 'DRAW ROUND'
              : `${state.fighters[last.winnerSlot].nickname.toUpperCase()} WINS ROUND`;
        }
      } else if (state.phase === 'match_end') {
        banner =
          state.winnerSlot === null
            ? 'MATCH DRAW'
            : `${state.fighters[state.winnerSlot].nickname.toUpperCase()} WINS!`;
        if (state.endReason === 'admin_terminated') subBanner = 'STOPPED BY ADMIN';
        else if (state.endReason === 'disconnect') subBanner = 'OPPONENT DISCONNECTED';
      }
    }

    if (banner) {
      ctx.fillStyle = 'rgba(8, 10, 20, 0.72)';
      ctx.fillRect(0, STAGE_HEIGHT / 2 - 26, STAGE_WIDTH, subBanner ? 58 : 44);
      ctx.fillStyle = '#f2c14e';
      ctx.fillRect(0, STAGE_HEIGHT / 2 - 26, STAGE_WIDTH, 2);
      ctx.fillRect(0, STAGE_HEIGHT / 2 + (subBanner ? 30 : 16), STAGE_WIDTH, 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = compact ? 'bold 16px monospace' : 'bold 22px monospace';
      ctx.fillStyle = '#0c0e18';
      ctx.fillText(banner, STAGE_WIDTH / 2 + 2, STAGE_HEIGHT / 2 - 2);
      ctx.fillStyle = banner === 'FIGHT!' ? '#64ff9e' : banner.includes('K.O.') ? '#ff4e58' : '#ffe868';
      ctx.fillText(banner, STAGE_WIDTH / 2, STAGE_HEIGHT / 2 - 4);
      if (subBanner) {
        ctx.font = 'bold 10px monospace';
        ctx.fillStyle = '#dce8ff';
        ctx.fillText(subBanner, STAGE_WIDTH / 2, STAGE_HEIGHT / 2 + 18);
      }
    }
  }

  private drawPortraitFrame(x: number, y: number, size: number, f: FighterState, accent: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#0c1020';
    ctx.fillRect(x, y, size, size);
    const img = this.assets.portraits[f.id];
    if (img) {
      ctx.drawImage(img, x + 1, y + 1, size - 2, size - 2);
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, size, size);
  }

  private drawHealthBar(
    x: number,
    y: number,
    w: number,
    h: number,
    pct: number,
    trailPct: number,
    leftSide: boolean,
  ): void {
    const ctx = this.ctx;
    const clamped = Math.max(0, Math.min(1, pct));
    const trail = Math.max(clamped, Math.min(1, trailPct));
    ctx.fillStyle = '#1b1d2e';
    ctx.fillRect(x, y, w, h);

    // Trailing damage bar (amber-red)
    const tw = Math.round(w * trail);
    ctx.fillStyle = '#e05a2b';
    if (leftSide) ctx.fillRect(x + (w - tw), y + 1, tw, h - 2);
    else ctx.fillRect(x, y + 1, tw, h - 2);

    // Active HP fill (vibrant emerald -> gold -> crimson)
    const fw = Math.round(w * clamped);
    const fillCol = clamped > 0.5 ? '#3ae87a' : clamped > 0.25 ? '#f5c23b' : '#ff3d4e';
    ctx.fillStyle = fillCol;
    if (leftSide) ctx.fillRect(x + (w - fw), y + 1, fw, h - 2);
    else ctx.fillRect(x, y + 1, fw, h - 2);

    // Top glossy arcade highlight
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    if (leftSide) ctx.fillRect(x + (w - fw), y + 1, fw, 3);
    else ctx.fillRect(x, y + 1, fw, 3);

    ctx.strokeStyle = '#d4deee';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
  }

  private drawMeterBar(
    x: number,
    y: number,
    w: number,
    h: number,
    pct: number,
    leftSide: boolean,
    tick: number,
  ): void {
    const ctx = this.ctx;
    const clamped = Math.max(0, Math.min(1, pct));
    const fw = Math.round(w * clamped);
    const ready = clamped >= 0.4;
    ctx.fillStyle = '#14182a';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = ready && tick % 12 < 6 ? '#74f5ff' : ready ? '#2ebdff' : '#406090';
    if (leftSide) ctx.fillRect(x, y + 1, fw, h - 2);
    else ctx.fillRect(x + (w - fw), y + 1, fw, h - 2);
    ctx.strokeStyle = ready ? '#8bf2ff' : '#586888';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
  }

  private drawRoundOrb(cx: number, cy: number, filled: boolean, color: string): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = filled ? color : '#1c2238';
    ctx.fill();
    ctx.strokeStyle = '#cfd8ea';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  private drawComboBadge(x: number, y: number, count: number, color: string, align: 'left' | 'right'): void {
    const ctx = this.ctx;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.font = 'bold 14px monospace';
    ctx.fillStyle = '#0c0e18';
    ctx.fillText(`${count} HIT COMBO!`, x + 1, y + 1);
    ctx.fillStyle = color;
    ctx.fillText(`${count} HIT COMBO!`, x, y);
  }
}
