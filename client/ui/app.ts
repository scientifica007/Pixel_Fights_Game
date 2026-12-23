import { AIController } from '@shared/ai/ai-controller.js';
import { ARENA_IDS, ARENAS } from '@shared/arenas/arenas.js';
import { FIGHTER_IDS, FIGHTER_ROSTER } from '@shared/characters/roster.js';
import { CombatEngine } from '@shared/combat-engine/engine.js';
import type { RoomSummary } from '@shared/protocol/messages.js';
import {
  TICK_RATE,
  createEmptyInput,
  type ArenaId,
  type DiagnosticsReport,
  type Difficulty,
  type FighterId,
  type GameMode,
  type Locale,
  type MatchState,
} from '@shared/types/index.js';
import { SfxEngine } from '../audio/sfx.js';
import { I18n } from '../i18n/translations.js';
import {
  InputManager,
  formatKeyCode,
  type ControlAction,
} from '../input/input-manager.js';
import { LanClient } from '../network/lan-client.js';
import { getAssetUrl, loadAllGameAssets, type LoadedAssets } from '../renderer/assets.js';
import { FightRenderer } from '../renderer/canvas-renderer.js';

declare const __DEPLOY_TARGET__: 'lan' | 'pages';
declare const __APP_VERSION__: string;
declare const __BUILD_ID__: string;

type Screen =
  | 'menu'
  | 'select'
  | 'versus'
  | 'fight'
  | 'lan_lobby'
  | 'settings'
  | 'howto'
  | 'about';

type TouchMode = 'auto' | 'on' | 'off';
type DummyMode = 'stand' | 'block' | 'cpu';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class PixelFightsApp {
  private readonly root: HTMLElement;
  private readonly i18n = new I18n();
  private readonly sfx = new SfxEngine();
  private readonly input = new InputManager();
  private readonly isPages: boolean;
  private assets: LoadedAssets | null = null;

  private screen: Screen = 'menu';
  private gameMode: GameMode = 'single';
  private p1Fighter: FighterId = 'atlas';
  private p2Fighter: FighterId = 'kage';
  private selectedArena: ArenaId = 'neon_city';
  private difficulty: Difficulty = 'normal';
  private selectingSlot: 0 | 1 = 0;

  // Settings persisted locally
  private reducedMotion = false;
  private touchMode: TouchMode = 'auto';

  // Active Match Runtime
  private engine: CombatEngine | null = null;
  private ai: AIController | null = null;
  private renderer: FightRenderer | null = null;
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private accumulator = 0;
  private paused = false;
  private showResultsModal = false;
  private trainingHitboxes = false;
  private trainingDummy: DummyMode = 'stand';
  private latestState: MatchState | null = null;
  private matchStartWallMs = 0;
  private lastSfxTick = -1;

  // Frame-time diagnostics
  private frameTimesMs: number[] = [];
  private appErrors: Array<{ time: string; source: string; message: string }> = [];

  // LAN state
  private lanClient: LanClient | null = null;
  private lanStatus: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  private lanNickname = 'Player';
  private lanRooms: RoomSummary[] = [];
  private lanOnlinePlayers = 0;
  private lanCurrentRoom: RoomSummary | null = null;
  private lanMySlot: 0 | 1 | null = null;
  private lanError: string | null = null;
  private lanPingMs = 0;

  // Rebind UI tracking
  private rebindingTarget: { slot: 0 | 1; action: ControlAction } | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.isPages =
      typeof __DEPLOY_TARGET__ !== 'undefined' && __DEPLOY_TARGET__ === 'pages';

    if (typeof localStorage !== 'undefined') {
      this.reducedMotion = localStorage.getItem('pf_reduced_motion') === '1';
      const tm = localStorage.getItem('pf_touch_mode');
      if (tm === 'auto' || tm === 'on' || tm === 'off') this.touchMode = tm;
      const nick = localStorage.getItem('pf_nickname');
      if (nick) this.lanNickname = nick;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('error', (ev) => {
        this.recordError('window.error', ev.message || 'Unknown error');
      });
      window.addEventListener('unhandledrejection', (ev) => {
        this.recordError('unhandledrejection', String(ev.reason));
      });
    }
  }

  public async init(): Promise<void> {
    this.renderScreen();
    try {
      this.assets = await loadAllGameAssets();
    } catch (err) {
      this.recordError('assets', String(err));
    }
    this.renderScreen();
  }

  private recordError(source: string, message: string): void {
    this.appErrors.push({ time: new Date().toISOString(), source, message });
    if (this.appErrors.length > 40) this.appErrors.shift();
  }

  private shouldShowTouchControls(): boolean {
    if (this.touchMode === 'on') return true;
    if (this.touchMode === 'off') return false;
    if (this.gameMode === 'local_versus') return false;
    return (
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0 || window.innerWidth <= 900)
    );
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.input.setPauseCallback(null);
    this.input.clearAll();
  }

  private setScreen(s: Screen): void {
    if (this.screen === 'fight' && s !== 'fight') {
      this.stopLoop();
    }
    this.screen = s;
    this.renderScreen();
  }

  private renderScreen(): void {
    this.i18n.applyDocumentDir();
    switch (this.screen) {
      case 'menu':
        this.renderMainMenu();
        break;
      case 'select':
        this.renderSelectScreen();
        break;
      case 'versus':
        this.renderVersusScreen();
        break;
      case 'fight':
        this.renderFightScreen();
        break;
      case 'lan_lobby':
        this.renderLanLobby();
        break;
      case 'settings':
        this.renderSettingsScreen();
        break;
      case 'howto':
        this.renderHowToScreen();
        break;
      case 'about':
        this.renderAboutScreen();
        break;
    }
  }

  private langSwitcherHtml(): string {
    const loc = this.i18n.getLocale();
    return `
      <div class="lang-switcher">
        <button class="btn btn-sm ${loc === 'en' ? 'btn-active' : ''}" data-lang="en">EN</button>
        <button class="btn btn-sm ${loc === 'ar' ? 'btn-active' : ''}" data-lang="ar">العربية</button>
        <button class="btn btn-sm ${loc === 'fr' ? 'btn-active' : ''}" data-lang="fr">FR</button>
      </div>
    `;
  }

  private bindLangSwitcher(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sfx.unlock();
        this.sfx.playUiClick();
        const lang = btn.dataset.lang as Locale;
        this.i18n.setLocale(lang);
        this.renderScreen();
      });
    });
  }

  private renderMainMenu(): void {
    const t = (k: string) => this.i18n.t(k);
    const editionLabel = this.isPages ? t('app.edition.pages') : t('app.edition.lan');
    const showcase = FIGHTER_IDS.map(
      (id) =>
        `<img class="pixel-img" src="${getAssetUrl(`assets/portraits/${id}.png`)}" alt="${FIGHTER_ROSTER[id].name}" title="${FIGHTER_ROSTER[id].name}" />`,
    ).join('');

    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <span class="edition-pill">${esc(editionLabel)}</span>
          ${this.langSwitcherHtml()}
        </div>

        <div class="hero-header">
          <h1 class="hero-logo">${esc(t('app.title'))}</h1>
          <div class="hero-sub">${esc(t('app.subtitle'))}</div>
        </div>

        <div class="menu-showcase">${showcase}</div>

        <div class="menu-grid">
          <button class="btn btn-primary" id="btn-single">⚔️ ${esc(t('menu.single'))}</button>
          <button class="btn" id="btn-local">🎮 ${esc(t('menu.local_versus'))}</button>
          ${
            this.isPages
              ? `<button class="btn" id="btn-lan" disabled title="${esc(t('menu.lan_disabled_hint'))}">📡 ${esc(t('menu.lan'))} — <small>${esc(t('menu.lan_disabled_hint'))}</small></button>`
              : `<button class="btn" id="btn-lan">📡 ${esc(t('menu.lan'))}</button>`
          }
          <button class="btn" id="btn-training">🥋 ${esc(t('menu.training'))}</button>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
            <button class="btn btn-sm" id="btn-settings">⚙️ ${esc(t('menu.settings'))}</button>
            <button class="btn btn-sm" id="btn-howto">📖 ${esc(t('menu.how_to_play'))}</button>
            <button class="btn btn-sm" id="btn-about">ℹ️ ${esc(t('menu.about'))}</button>
          </div>
        </div>
      </div>
    `;

    this.bindLangSwitcher();
    const bindNav = (id: string, fn: () => void) => {
      this.root.querySelector(`#${id}`)?.addEventListener('click', () => {
        this.sfx.unlock();
        this.sfx.playUiConfirm();
        fn();
      });
    };

    bindNav('btn-single', () => {
      this.gameMode = 'single';
      this.selectingSlot = 0;
      this.setScreen('select');
    });
    bindNav('btn-local', () => {
      this.gameMode = 'local_versus';
      this.selectingSlot = 0;
      this.setScreen('select');
    });
    if (!this.isPages) {
      bindNav('btn-lan', () => {
        this.gameMode = 'lan';
        this.setScreen('lan_lobby');
      });
    }
    bindNav('btn-training', () => {
      this.gameMode = 'training';
      this.selectingSlot = 0;
      this.setScreen('select');
    });
    bindNav('btn-settings', () => this.setScreen('settings'));
    bindNav('btn-howto', () => this.setScreen('howto'));
    bindNav('btn-about', () => this.setScreen('about'));
  }

  private renderSelectScreen(): void {
    const t = (k: string) => this.i18n.t(k);
    const activeFighter = FIGHTER_ROSTER[this.selectingSlot === 0 ? this.p1Fighter : this.p2Fighter];

    const fighterCards = FIGHTER_IDS.map((id) => {
      const f = FIGHTER_ROSTER[id];
      const cls = [
        'fighter-card',
        this.p1Fighter === id ? 'sel-p1' : '',
        this.p2Fighter === id ? 'sel-p2' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const tag =
        this.p1Fighter === id && this.p2Fighter === id
          ? 'P1 / P2'
          : this.p1Fighter === id
            ? 'P1'
            : this.p2Fighter === id
              ? this.gameMode === 'single'
                ? 'CPU'
                : 'P2'
              : '';
      return `
        <button class="${cls}" data-fighter="${id}">
          <img class="pixel-img" src="${getAssetUrl(`assets/portraits/${id}.png`)}" alt="${f.name}" />
          <div class="fname">${f.name}</div>
          <div class="ftitle">${esc(t(f.titleKey))}</div>
          ${tag ? `<span class="edition-pill" style="font-size:0.65rem">${tag}</span>` : ''}
        </button>
      `;
    }).join('');

    const statBar = (label: string, val: number) => `
      <div class="stat-row">
        <span>${esc(label)}</span>
        <div class="stat-track"><div class="stat-fill" style="width:${val * 10}%"></div></div>
        <span>${val}</span>
      </div>
    `;

    const arenaCards = ARENA_IDS.map((aid) => {
      const a = ARENAS[aid];
      return `
        <button class="arena-card ${this.selectedArena === aid ? 'selected' : ''}" data-arena="${aid}">
          <img class="pixel-img" src="${getAssetUrl(a.thumbPath)}" alt="${esc(t(a.nameKey))}" />
          <div class="arena-meta">
            <div style="font-weight:700;font-size:0.86rem;">${esc(t(a.nameKey))}</div>
            <div class="hint-text" style="font-size:0.74rem;margin:2px 0 0;">${esc(t(a.descKey))}</div>
          </div>
        </button>
      `;
    }).join('');

    const diffButtons =
      this.gameMode === 'single'
        ? `
      <div style="margin-top:10px;">
        <div class="hint-text" style="font-weight:700;">${esc(t('select.difficulty'))}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
          ${(['easy', 'normal', 'hard', 'expert'] as Difficulty[])
            .map(
              (d) =>
                `<button class="btn btn-sm ${this.difficulty === d ? 'btn-active' : ''}" data-diff="${d}">${esc(t(`diff.${d}`))}</button>`,
            )
            .join('')}
        </div>
      </div>`
        : '';

    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="btn btn-sm" id="btn-back">← ${esc(t('menu.back'))}</button>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="btn btn-sm ${this.selectingSlot === 0 ? 'btn-active' : ''}" id="tab-p1" style="border-color:var(--accent-cyan)">
              ${esc(t('select.p1'))}: ${FIGHTER_ROSTER[this.p1Fighter].name}
            </button>
            <button class="btn btn-sm ${this.selectingSlot === 1 ? 'btn-active' : ''}" id="tab-p2" style="border-color:var(--accent-red)">
              ${esc(this.gameMode === 'single' ? t('select.cpu') : t('select.p2'))}: ${FIGHTER_ROSTER[this.p2Fighter].name}
            </button>
          </div>
          ${this.langSwitcherHtml()}
        </div>

        <div class="select-layout">
          <div class="panel">
            <h2 class="section-title">${esc(t('select.title'))}</h2>
            <div class="fighter-grid">${fighterCards}</div>
            ${diffButtons}
          </div>

          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="panel">
              <h2 class="section-title">${esc(t('select.profile'))}: ${activeFighter.name}</h2>
              <div style="display:flex;gap:12px;align-items:center;margin-bottom:8px;">
                <img class="pixel-img" style="width:76px;height:76px;border:2px solid var(--border-gold);border-radius:4px;" src="${getAssetUrl(`assets/portraits/${activeFighter.id}.png`)}" alt="${activeFighter.name}" />
                <div>
                  <div style="font-weight:800;color:var(--accent-cyan);">${esc(t(activeFighter.titleKey))}</div>
                  <div class="hint-text" style="font-size:0.8rem;">${esc(t(activeFighter.loreKey))}</div>
                  <div style="font-size:0.8rem;margin-top:4px;color:var(--border-gold);">★ ${esc(t('select.special_move'))}: ${esc(t(activeFighter.specialNameKey))}</div>
                </div>
              </div>
              ${statBar(t('select.stat.power'), activeFighter.ratings.power)}
              ${statBar(t('select.stat.speed'), activeFighter.ratings.speed)}
              ${statBar(t('select.stat.defense'), activeFighter.ratings.defense)}
              ${statBar(t('select.stat.range'), activeFighter.ratings.range)}
              ${statBar(t('select.stat.special'), activeFighter.ratings.special)}
            </div>

            <div class="panel">
              <h2 class="section-title">${esc(t('select.arena'))}</h2>
              <div class="arena-grid">${arenaCards}</div>
            </div>
          </div>
        </div>

        <button class="btn btn-primary" id="btn-start-match" style="min-width:260px;font-size:1.1rem;">
          ⚔️ ${esc(t('menu.fight'))}
        </button>
      </div>
    `;

    this.bindLangSwitcher();
    this.root.querySelector('#btn-back')?.addEventListener('click', () => {
      this.sfx.playUiClick();
      this.setScreen('menu');
    });
    this.root.querySelector('#tab-p1')?.addEventListener('click', () => {
      this.selectingSlot = 0;
      this.sfx.playUiClick();
      this.renderSelectScreen();
    });
    this.root.querySelector('#tab-p2')?.addEventListener('click', () => {
      this.selectingSlot = 1;
      this.sfx.playUiClick();
      this.renderSelectScreen();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-fighter]').forEach((el) => {
      el.addEventListener('click', () => {
        const fid = el.dataset.fighter as FighterId;
        if (this.selectingSlot === 0) this.p1Fighter = fid;
        else this.p2Fighter = fid;
        this.sfx.playUiClick();
        this.renderSelectScreen();
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-arena]').forEach((el) => {
      el.addEventListener('click', () => {
        this.selectedArena = el.dataset.arena as ArenaId;
        this.sfx.playUiClick();
        this.renderSelectScreen();
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((el) => {
      el.addEventListener('click', () => {
        this.difficulty = el.dataset.diff as Difficulty;
        this.sfx.playUiClick();
        this.renderSelectScreen();
      });
    });
    this.root.querySelector('#btn-start-match')?.addEventListener('click', () => {
      this.sfx.unlock();
      this.sfx.playUiConfirm();
      this.setScreen('versus');
    });
  }

  private renderVersusScreen(): void {
    const t = (k: string) => this.i18n.t(k);
    const f1 = FIGHTER_ROSTER[this.p1Fighter];
    const f2 = FIGHTER_ROSTER[this.p2Fighter];
    const arena = ARENAS[this.selectedArena];

    this.root.innerHTML = `
      <div class="versus-screen">
        <div class="edition-pill">${esc(t(arena.nameKey))}</div>
        <div class="versus-row">
          <div class="vs-fighter">
            <img class="pixel-img" src="${getAssetUrl(`assets/portraits/${f1.id}.png`)}" alt="${f1.name}" />
            <h2 style="margin:8px 0 2px;color:var(--accent-cyan);">${f1.name}</h2>
            <div class="hint-text">${esc(t(f1.titleKey))}</div>
          </div>
          <div class="vs-badge">VS</div>
          <div class="vs-fighter">
            <img class="pixel-img" src="${getAssetUrl(`assets/portraits/${f2.id}.png`)}" alt="${f2.name}" />
            <h2 style="margin:8px 0 2px;color:var(--accent-red);">${f2.name}</h2>
            <div class="hint-text">${esc(t(f2.titleKey))}</div>
          </div>
        </div>
        <button class="btn btn-primary" id="btn-go-fight">${esc(t('menu.fight'))}</button>
      </div>
    `;

    const launch = () => {
      if (this.screen !== 'versus') return;
      this.startLocalMatch();
    };
    this.root.querySelector('#btn-go-fight')?.addEventListener('click', launch);
    window.setTimeout(launch, 1100);
  }

  private startLocalMatch(): void {
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    const p2Label =
      this.gameMode === 'single'
        ? `CPU (${this.difficulty.toUpperCase()})`
        : this.gameMode === 'training'
          ? 'DUMMY'
          : 'PLAYER 2';

    this.engine = new CombatEngine({
      matchId: `local-${seed.toString(16)}`,
      seed,
      arenaId: this.selectedArena,
      fighters: [this.p1Fighter, this.p2Fighter],
      nicknames: ['PLAYER 1', p2Label],
      roundTimeSeconds: 60,
      roundsToWin: 2,
      trainingMode: this.gameMode === 'training',
    });
    this.ai =
      this.gameMode === 'single' || this.gameMode === 'training'
        ? new AIController(1, this.gameMode === 'training' ? 'normal' : this.difficulty, seed)
        : null;
    this.latestState = this.engine.state;
    this.paused = false;
    this.showResultsModal = false;
    this.frameTimesMs = [];
    this.matchStartWallMs = performance.now();
    this.lastSfxTick = -1;
    this.setScreen('fight');
  }

  private renderFightScreen(): void {
    const t = (k: string) => this.i18n.t(k);
    const showTouch = this.shouldShowTouchControls();

    this.root.innerHTML = `
      <div class="fight-shell" id="fight-shell">
        <canvas class="fight-canvas" id="fight-canvas"></canvas>

        <div class="fight-topbar">
          ${this.gameMode === 'lan' ? `<span class="ping-pill" id="lan-ping-badge">${esc(t('lan.ping'))}: ${this.lanPingMs}ms</span>` : ''}
          <button class="btn btn-sm" id="btn-pause-fight">⏸ ${esc(t('menu.pause'))}</button>
          <button class="btn btn-sm" id="btn-fs-fight">⛶</button>
        </div>

        ${
          this.gameMode === 'training'
            ? `
          <div class="training-bar">
            <button class="btn btn-sm ${this.trainingHitboxes ? 'btn-active' : ''}" id="tr-hitbox">${esc(t('training.hitboxes'))}</button>
            <button class="btn btn-sm ${this.trainingDummy === 'stand' ? 'btn-active' : ''}" data-dummy="stand">${esc(t('training.dummy_stand'))}</button>
            <button class="btn btn-sm ${this.trainingDummy === 'block' ? 'btn-active' : ''}" data-dummy="block">${esc(t('training.dummy_block'))}</button>
            <button class="btn btn-sm ${this.trainingDummy === 'cpu' ? 'btn-active' : ''}" data-dummy="cpu">${esc(t('training.dummy_cpu'))}</button>
            <button class="btn btn-sm" id="tr-reset">${esc(t('training.reset'))}</button>
          </div>`
            : ''
        }

        ${
          showTouch
            ? `
          <div class="touch-overlay" id="touch-overlay">
            <div class="touch-cluster touch-dpad">
              <div></div>
              <button class="tbtn" data-touch="up">▲</button>
              <div></div>
              <button class="tbtn" data-touch="left">◀</button>
              <button class="tbtn" data-touch="down">▼</button>
              <button class="tbtn" data-touch="right">▶</button>
            </div>
            <div class="touch-cluster touch-actions">
              <button class="tbtn tbtn-light" data-touch="light">L</button>
              <button class="tbtn tbtn-kick" data-touch="kick">K</button>
              <button class="tbtn tbtn-heavy" data-touch="heavy">H</button>
              <button class="tbtn tbtn-block" data-touch="block">BLK</button>
              <button class="tbtn tbtn-dodge" data-touch="dodge">DG</button>
              <button class="tbtn tbtn-special" data-touch="special">SP</button>
            </div>
          </div>`
            : ''
        }

        <div id="fight-modal-host"></div>
      </div>
    `;

    const canvas = this.root.querySelector<HTMLCanvasElement>('#fight-canvas');
    if (canvas && this.assets) {
      this.renderer = new FightRenderer(canvas, this.assets);
    }

    this.root.querySelector('#btn-pause-fight')?.addEventListener('click', () => this.togglePause());
    this.root.querySelector('#btn-fs-fight')?.addEventListener('click', () => this.toggleFullscreen());

    if (this.gameMode === 'training') {
      this.root.querySelector('#tr-hitbox')?.addEventListener('click', () => {
        this.trainingHitboxes = !this.trainingHitboxes;
        this.root.querySelector('#tr-hitbox')?.classList.toggle('btn-active', this.trainingHitboxes);
      });
      this.root.querySelectorAll<HTMLButtonElement>('[data-dummy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.trainingDummy = btn.dataset.dummy as DummyMode;
          this.root.querySelectorAll('[data-dummy]').forEach((b) => b.classList.remove('btn-active'));
          btn.classList.add('btn-active');
        });
      });
      this.root.querySelector('#tr-reset')?.addEventListener('click', () => this.startLocalMatch());
    }

    if (showTouch) {
      this.bindTouchOverlay();
    }

    this.input.setPauseCallback(() => this.togglePause());
    this.startFightLoop();
  }

  private bindTouchOverlay(): void {
    const pointerActionMap = new Map<number, { el: HTMLElement; action: ControlAction }>();
    const activeCount = new Map<ControlAction, number>();

    const press = (pointerId: number, el: HTMLElement, action: ControlAction) => {
      this.sfx.unlock();
      pointerActionMap.set(pointerId, { el, action });
      const count = (activeCount.get(action) ?? 0) + 1;
      activeCount.set(action, count);
      el.classList.add('active');
      this.input.setTouchAction(action, true);
    };

    const release = (pointerId: number) => {
      const entry = pointerActionMap.get(pointerId);
      if (!entry) return;
      pointerActionMap.delete(pointerId);
      const count = Math.max(0, (activeCount.get(entry.action) ?? 1) - 1);
      activeCount.set(entry.action, count);
      if (count === 0) {
        entry.el.classList.remove('active');
        this.input.setTouchAction(entry.action, false);
      }
    };

    this.root.querySelectorAll<HTMLElement>('[data-touch]').forEach((el) => {
      const action = el.dataset.touch as ControlAction;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        press(e.pointerId, el, action);
      });
      el.addEventListener('pointerup', (e) => {
        e.preventDefault();
        release(e.pointerId);
      });
      el.addEventListener('pointercancel', (e) => {
        e.preventDefault();
        release(e.pointerId);
      });
    });
  }

  private startFightLoop(): void {
    this.stopLoop();
    this.input.setPauseCallback(() => this.togglePause());
    this.lastFrameTs = performance.now();
    this.accumulator = 0;

    const fixedStepMs = 1000 / TICK_RATE;

    const frame = (ts: number) => {
      this.rafId = requestAnimationFrame(frame);
      const dt = Math.min(100, ts - this.lastFrameTs);
      this.lastFrameTs = ts;
      this.frameTimesMs.push(dt);
      if (this.frameTimesMs.length > 300) this.frameTimesMs.shift();

      if (this.gameMode === 'lan') {
        // Send live local player inputs to authoritative LAN server
        if (this.lanClient?.isConnected() && !this.paused) {
          const myInp = this.input.pollInput(0, true);
          this.lanClient.sendInput(myInp);
        }
        if (this.latestState && this.renderer) {
          this.playStateEvents(this.latestState);
          this.renderer.render(this.latestState, {
            reducedMotion: this.reducedMotion,
          });
          if (this.latestState.phase === 'match_end' && !this.showResultsModal) {
            this.showResultsModal = true;
            this.renderMatchResultsModal();
          }
        }
        return;
      }

      // Local deterministic 60Hz fixed timestep simulation
      if (!this.paused && this.engine) {
        this.accumulator += dt;
        let steps = 0;
        while (this.accumulator >= fixedStepMs && steps < 4) {
          const i0 = this.input.pollInput(0, true);
          let i1 = createEmptyInput();
          if (this.gameMode === 'local_versus') {
            i1 = this.input.pollInput(1, false);
          } else if (this.gameMode === 'single' && this.ai) {
            i1 = this.ai.nextInput(this.engine.state);
          } else if (this.gameMode === 'training') {
            if (this.trainingDummy === 'block') {
              i1.block = true;
            } else if (this.trainingDummy === 'cpu' && this.ai) {
              i1 = this.ai.nextInput(this.engine.state);
            }
          }
          this.engine.step(i0, i1);
          this.playStateEvents(this.engine.state);
          this.accumulator -= fixedStepMs;
          steps += 1;
        }
        this.latestState = this.engine.state;
        if (this.engine.state.phase === 'match_end' && !this.showResultsModal) {
          this.showResultsModal = true;
          this.renderMatchResultsModal();
        }
      }

      if (this.latestState && this.renderer) {
        this.renderer.render(this.latestState, {
          reducedMotion: this.reducedMotion,
          showHitboxes: this.gameMode === 'training' && this.trainingHitboxes,
        });
      }
    };

    this.rafId = requestAnimationFrame(frame);
  }

  private playStateEvents(state: MatchState): void {
    if (state.tick === this.lastSfxTick) return;
    this.lastSfxTick = state.tick;
    for (const ev of state.recentEvents) {
      this.sfx.playCombatEvent(ev);
    }
  }

  private togglePause(): void {
    if (this.showResultsModal) return;
    this.paused = !this.paused;
    this.input.clearAll();
    const host = this.root.querySelector('#fight-modal-host');
    if (!host) return;
    if (!this.paused) {
      host.innerHTML = '';
      return;
    }
    const t = (k: string) => this.i18n.t(k);
    host.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2 class="section-title" style="text-align:center;">${esc(t('menu.pause'))}</h2>
          <button class="btn btn-primary" id="pm-resume">${esc(t('menu.resume'))}</button>
          ${this.gameMode !== 'lan' ? `<button class="btn" id="pm-rematch">${esc(t('menu.rematch'))}</button>` : ''}
          <button class="btn" id="pm-diag">📊 ${esc(t('menu.export_diag'))}</button>
          <button class="btn btn-danger" id="pm-exit">${esc(t('menu.main_menu'))}</button>
        </div>
      </div>
    `;
    host.querySelector('#pm-resume')?.addEventListener('click', () => this.togglePause());
    host.querySelector('#pm-rematch')?.addEventListener('click', () => this.startLocalMatch());
    host.querySelector('#pm-diag')?.addEventListener('click', () => this.exportDiagnostics());
    host.querySelector('#pm-exit')?.addEventListener('click', () => {
      if (this.gameMode === 'lan') {
        this.lanClient?.leaveRoom();
        this.setScreen('lan_lobby');
      } else {
        this.setScreen('menu');
      }
    });
  }

  private renderMatchResultsModal(): void {
    const host = this.root.querySelector('#fight-modal-host');
    const st = this.latestState;
    if (!host || !st) return;
    const t = (k: string) => this.i18n.t(k);

    const headline =
      st.winnerSlot === null
        ? t('hud.draw')
        : `${st.fighters[st.winnerSlot].nickname} (${st.fighters[st.winnerSlot].id.toUpperCase()}) ${t('hud.wins')}`;

    const f0 = st.fighters[0];
    const f1 = st.fighters[1];

    host.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2 class="section-title" style="text-align:center;font-size:1.3rem;">🏆 ${esc(headline)}</h2>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:0.84rem;">
            <div class="panel" style="padding:10px;">
              <div style="font-weight:800;color:var(--accent-cyan);">${esc(f0.nickname)} (${f0.id.toUpperCase()})</div>
              <div>${esc(t('hud.hits'))}: ${f0.stats.hits} / ${f0.stats.attacks}</div>
              <div>${esc(t('hud.blocks'))}: ${f0.stats.blocks}</div>
              <div>${esc(t('hud.specials'))}: ${f0.stats.specials}</div>
              <div>${esc(t('hud.max_combo'))}: ${f0.stats.maxCombo}</div>
              <div>${esc(t('hud.damage'))}: ${f0.stats.damageDealt}</div>
            </div>
            <div class="panel" style="padding:10px;">
              <div style="font-weight:800;color:var(--accent-red);">${esc(f1.nickname)} (${f1.id.toUpperCase()})</div>
              <div>${esc(t('hud.hits'))}: ${f1.stats.hits} / ${f1.stats.attacks}</div>
              <div>${esc(t('hud.blocks'))}: ${f1.stats.blocks}</div>
              <div>${esc(t('hud.specials'))}: ${f1.stats.specials}</div>
              <div>${esc(t('hud.max_combo'))}: ${f1.stats.maxCombo}</div>
              <div>${esc(t('hud.damage'))}: ${f1.stats.damageDealt}</div>
            </div>
          </div>
          <button class="btn btn-primary" id="res-rematch">🔁 ${esc(t('menu.rematch'))}</button>
          <button class="btn" id="res-diag">📊 ${esc(t('menu.export_diag'))}</button>
          <button class="btn" id="res-menu">${esc(this.gameMode === 'lan' ? t('lan.title') : t('menu.main_menu'))}</button>
        </div>
      </div>
    `;

    host.querySelector('#res-rematch')?.addEventListener('click', () => {
      this.sfx.playUiConfirm();
      if (this.gameMode === 'lan') {
        this.lanClient?.requestRematch();
        this.showResultsModal = false;
        host.innerHTML = '';
        this.setScreen('lan_lobby');
      } else {
        this.startLocalMatch();
      }
    });
    host.querySelector('#res-diag')?.addEventListener('click', () => this.exportDiagnostics());
    host.querySelector('#res-menu')?.addEventListener('click', () => {
      this.sfx.playUiClick();
      if (this.gameMode === 'lan') {
        this.lanClient?.leaveRoom();
        this.setScreen('lan_lobby');
      } else {
        this.setScreen('menu');
      }
    });
  }

  // ---------- LAN MULTIPLAYER LOBBY ----------
  private ensureLanClient(): LanClient {
    if (this.lanClient) return this.lanClient;
    this.lanClient = new LanClient({
      onStatusChange: (status) => {
        this.lanStatus = status;
        if (status === 'disconnected') {
          this.lanCurrentRoom = null;
          this.lanMySlot = null;
        }
        if (this.screen === 'lan_lobby') this.renderLanLobby();
      },
      onWelcome: () => {
        this.lanError = null;
        this.lanClient?.listRooms();
        if (this.screen === 'lan_lobby') this.renderLanLobby();
      },
      onRoomList: (rooms, online) => {
        this.lanRooms = rooms;
        this.lanOnlinePlayers = online;
        if (this.screen === 'lan_lobby') this.renderLanLobby();
      },
      onRoomUpdate: (room, yourSlot) => {
        this.lanCurrentRoom = room;
        this.lanMySlot = yourSlot;
        this.lanError = null;
        if (this.screen === 'lan_lobby') this.renderLanLobby();
      },
      onRoomClosed: (_roomId, reason) => {
        this.lanCurrentRoom = null;
        this.lanMySlot = null;
        this.lanError = reason;
        if (this.screen === 'fight') this.setScreen('lan_lobby');
        else if (this.screen === 'lan_lobby') this.renderLanLobby();
      },
      onMatchStart: (_roomId, _matchId, _yourSlot, state) => {
        this.gameMode = 'lan';
        this.latestState = state;
        this.paused = false;
        this.showResultsModal = false;
        this.frameTimesMs = [];
        this.matchStartWallMs = performance.now();
        this.lastSfxTick = -1;
        this.setScreen('fight');
      },
      onMatchState: (state) => {
        this.latestState = state;
      },
      onMatchEnd: (state) => {
        this.latestState = state;
      },
      onError: (_code, message) => {
        this.lanError = message;
        if (this.screen === 'lan_lobby') this.renderLanLobby();
      },
      onLatency: (rttMs) => {
        this.lanPingMs = rttMs;
        const badge = this.root.querySelector('#lan-ping-badge');
        if (badge) badge.textContent = `${this.i18n.t('lan.ping')}: ${rttMs}ms`;
      },
    });
    return this.lanClient;
  }

  private renderLanLobby(): void {
    const t = (k: string) => this.i18n.t(k);
    const connected = this.lanStatus === 'connected';

    let bodyHtml = '';
    if (!connected) {
      bodyHtml = `
        <div class="panel" style="max-width:480px;">
          <h2 class="section-title">${esc(t('lan.title'))}</h2>
          <div class="notice-banner" style="margin-bottom:12px;">ℹ️ ${esc(t('lan.notice'))}</div>
          ${this.lanError ? `<div class="error-banner" style="margin-bottom:10px;">⚠️ ${esc(this.lanError)}</div>` : ''}
          <label class="hint-text" for="lan-nick-input">${esc(t('lan.nickname'))}</label>
          <div style="display:flex;gap:8px;margin-top:6px;">
            <input id="lan-nick-input" class="input-text" style="flex:1;" maxlength="20" value="${esc(this.lanNickname)}" />
            <button class="btn btn-primary" id="btn-lan-connect">${esc(this.lanStatus === 'connecting' ? t('lan.connecting') : t('lan.connect'))}</button>
          </div>
        </div>
      `;
    } else if (this.lanCurrentRoom) {
      const room = this.lanCurrentRoom;
      const myPlayer = room.players.find((p) => p.slot === this.lanMySlot);
      const fighterBtns = FIGHTER_IDS.map(
        (fid) => `
          <button class="btn btn-sm ${myPlayer?.fighterId === fid ? 'btn-active' : ''}" data-lan-fighter="${fid}">
            <img class="pixel-img" src="${getAssetUrl(`assets/portraits/${fid}.png`)}" style="width:24px;height:24px;border-radius:3px;" alt="${FIGHTER_ROSTER[fid].name}" />
            ${FIGHTER_ROSTER[fid].name}
          </button>`,
      ).join('');
      const arenaOpts = ARENA_IDS.map(
        (aid) =>
          `<option value="${aid}" ${room.arenaId === aid ? 'selected' : ''}>${esc(t(ARENAS[aid].nameKey))}</option>`,
      ).join('');

      bodyHtml = `
        <div class="panel screen-narrow">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
            <h2 class="section-title" style="margin:0;">🏟️ ${esc(room.roomName)} (${room.roomId})</h2>
            <button class="btn btn-sm btn-danger" id="btn-leave-room">${esc(t('lan.leave'))}</button>
          </div>
          <div class="notice-banner" style="margin-bottom:12px;">ℹ️ ${esc(t('lan.notice'))}</div>
          ${this.lanError ? `<div class="error-banner" style="margin-bottom:10px;">⚠️ ${esc(this.lanError)}</div>` : ''}

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
            ${[0, 1]
              .map((slot) => {
                const pl = room.players.find((p) => p.slot === slot);
                if (!pl) {
                  return `<div class="panel" style="border-style:dashed;text-align:center;">
                    <div class="hint-text">${esc(t('lan.waiting_p2'))}</div>
                  </div>`;
                }
                return `<div class="panel" style="border-color:${slot === 0 ? 'var(--accent-cyan)' : 'var(--accent-red)'};">
                  <div style="display:flex;gap:10px;align-items:center;">
                    <img class="pixel-img" src="${getAssetUrl(`assets/portraits/${pl.fighterId}.png`)}" style="width:54px;height:54px;border-radius:4px;" alt="${pl.fighterId}" />
                    <div>
                      <div style="font-weight:800;">${esc(pl.nickname)} ${slot === this.lanMySlot ? '(YOU)' : ''}</div>
                      <div class="hint-text">${FIGHTER_ROSTER[pl.fighterId].name}</div>
                      <span class="edition-pill" style="margin-top:4px;border-color:${pl.ready ? 'var(--accent-green)' : 'var(--border-dim)'};color:${pl.ready ? 'var(--accent-green)' : 'var(--text-muted)'};">
                        ${pl.ready ? '✓ ' + esc(t('lan.ready')) : esc(t('lan.waiting'))}
                      </span>
                    </div>
                  </div>
                </div>`;
              })
              .join('')}
          </div>

          <div style="margin-bottom:10px;">
            <div class="hint-text" style="margin-bottom:6px;font-weight:700;">${esc(t('select.title'))}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">${fighterBtns}</div>
          </div>

          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between;margin-top:12px;">
            <div>
              <label class="hint-text" for="lan-room-arena">${esc(t('select.arena'))}:</label>
              <select id="lan-room-arena" class="input-select" ${this.lanMySlot !== 0 ? 'disabled' : ''}>${arenaOpts}</select>
            </div>
            <button class="btn ${myPlayer?.ready ? 'btn-active' : 'btn-primary'}" id="btn-toggle-ready" style="min-width:190px;">
              ${myPlayer?.ready ? '✓ ' + esc(t('lan.ready')) : esc(t('lan.not_ready'))}
            </button>
          </div>
          <div class="hint-text" style="margin-top:8px;">${room.players.length < 2 ? esc(t('lan.waiting_p2')) : esc(t('lan.waiting_ready'))}</div>
        </div>
      `;
    } else {
      const roomItems =
        this.lanRooms.length === 0
          ? `<div class="hint-text">${esc(t('lan.no_rooms'))}</div>`
          : this.lanRooms
              .map((r) => {
                const full = r.players.length >= 2 || r.status !== 'waiting';
                const names = r.players.map((p) => esc(p.nickname)).join(' vs ');
                return `
                  <div class="room-row">
                    <div>
                      <div style="font-weight:800;">${esc(r.roomName)} <span class="hint-text">(${esc(t(ARENAS[r.arenaId].nameKey))})</span></div>
                      <div class="hint-text">${names || '-'} • ${r.players.length}/2 • ${r.status === 'in_match' ? esc(t('lan.in_match')) : esc(t('lan.waiting'))}</div>
                    </div>
                    <button class="btn btn-sm btn-primary" data-join-room="${r.roomId}" ${full ? 'disabled' : ''}>
                      ${full ? esc(t('lan.full')) : esc(t('lan.join'))}
                    </button>
                  </div>
                `;
              })
              .join('');

      bodyHtml = `
        <div class="screen-narrow" style="display:flex;flex-direction:column;gap:12px;">
          <div class="notice-banner">
            🟢 ${esc(t('lan.connected'))} • ${esc(t('lan.online'))}: <strong>${this.lanOnlinePlayers}</strong> • ${esc(t('lan.ping'))}: <strong>${this.lanPingMs}ms</strong>
            <div style="margin-top:4px;opacity:0.9;">ℹ️ ${esc(t('lan.notice'))}</div>
          </div>
          ${this.lanError ? `<div class="error-banner">⚠️ ${esc(this.lanError)}</div>` : ''}

          <div class="panel">
            <h2 class="section-title">${esc(t('lan.create_room'))}</h2>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input id="new-room-name" class="input-text" style="flex:1;min-width:180px;" maxlength="28" value="${esc(`${this.lanNickname}'s Arena`)}" placeholder="${esc(t('lan.room_name'))}" />
              <select id="new-room-arena" class="input-select">
                ${ARENA_IDS.map((aid) => `<option value="${aid}">${esc(t(ARENAS[aid].nameKey))}</option>`).join('')}
              </select>
              <button class="btn btn-primary" id="btn-create-room">+ ${esc(t('lan.create_room'))}</button>
            </div>
          </div>

          <div class="panel">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <h2 class="section-title" style="margin:0;">${esc(t('lan.rooms'))}</h2>
              <button class="btn btn-sm" id="btn-refresh-rooms">↻</button>
            </div>
            <div class="room-list">${roomItems}</div>
          </div>
        </div>
      `;
    }

    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="btn btn-sm" id="btn-lan-back">← ${esc(t('menu.back'))}</button>
          <span class="edition-pill">${esc(t('lan.title'))}</span>
          ${this.langSwitcherHtml()}
        </div>
        ${bodyHtml}
      </div>
    `;

    this.bindLangSwitcher();
    this.root.querySelector('#btn-lan-back')?.addEventListener('click', () => {
      this.sfx.playUiClick();
      this.lanClient?.disconnect();
      this.lanStatus = 'disconnected';
      this.lanCurrentRoom = null;
      this.setScreen('menu');
    });

    this.root.querySelector('#btn-lan-connect')?.addEventListener('click', () => {
      const inp = this.root.querySelector<HTMLInputElement>('#lan-nick-input');
      const nick = (inp?.value ?? '').trim() || 'Player';
      this.lanNickname = nick;
      if (typeof localStorage !== 'undefined') localStorage.setItem('pf_nickname', nick);
      this.sfx.unlock();
      this.sfx.playUiConfirm();
      this.ensureLanClient().connect(nick);
    });

    this.root.querySelector('#btn-create-room')?.addEventListener('click', () => {
      const rname = this.root.querySelector<HTMLInputElement>('#new-room-name')?.value.trim() || 'Arena';
      const arena = (this.root.querySelector<HTMLSelectElement>('#new-room-arena')?.value as ArenaId) || 'neon_city';
      this.sfx.playUiConfirm();
      this.lanClient?.createRoom(rname, arena, this.p1Fighter);
    });

    this.root.querySelector('#btn-refresh-rooms')?.addEventListener('click', () => {
      this.lanClient?.listRooms();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-join-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.dataset.joinRoom!;
        this.sfx.playUiConfirm();
        this.lanClient?.joinRoom(rid, this.p2Fighter);
      });
    });

    this.root.querySelector('#btn-leave-room')?.addEventListener('click', () => {
      this.sfx.playUiClick();
      this.lanClient?.leaveRoom();
      this.lanCurrentRoom = null;
      this.lanMySlot = null;
      this.renderLanLobby();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-lan-fighter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fid = btn.dataset.lanFighter as FighterId;
        this.sfx.playUiClick();
        this.lanClient?.selectFighter(fid);
      });
    });

    this.root.querySelector('#lan-room-arena')?.addEventListener('change', (e) => {
      const aid = (e.target as HTMLSelectElement).value as ArenaId;
      this.lanClient?.selectArena(aid);
    });

    this.root.querySelector('#btn-toggle-ready')?.addEventListener('click', () => {
      const me = this.lanCurrentRoom?.players.find((p) => p.slot === this.lanMySlot);
      this.sfx.playUiConfirm();
      this.lanClient?.setReady(!(me?.ready ?? false));
    });
  }

  // ---------- SETTINGS / HOW TO PLAY / ABOUT ----------
  private renderSettingsScreen(): void {
    const t = (k: string) => this.i18n.t(k);
    const p1Keys = this.input.getBindings(0);
    const p2Keys = this.input.getBindings(1);
    const actions: ControlAction[] = [
      'left', 'right', 'up', 'down', 'light', 'kick', 'heavy', 'special', 'block', 'dash', 'dodge',
    ];

    const renderKeyGrid = (slot: 0 | 1, keys: Record<ControlAction, string>) =>
      actions
        .map((act) => {
          const isListening = this.rebindingTarget?.slot === slot && this.rebindingTarget?.action === act;
          return `
            <div class="key-row">
              <span>${esc(t(`ctrl.${act}`))}</span>
              <button class="btn btn-sm ${isListening ? 'btn-primary' : ''}" data-rebind-slot="${slot}" data-rebind-act="${act}">
                ${isListening ? esc(t('settings.press_key')) : esc(formatKeyCode(keys[act]))}
              </button>
            </div>
          `;
        })
        .join('');

    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="btn btn-sm" id="btn-set-back">← ${esc(t('menu.back'))}</button>
          <span class="edition-pill">${esc(t('settings.title'))}</span>
          ${this.langSwitcherHtml()}
        </div>

        <div class="screen-narrow" style="display:flex;flex-direction:column;gap:12px;">
          <div class="panel">
            <h2 class="section-title">${esc(t('settings.title'))}</h2>
            <div style="display:grid;gap:10px;">
              <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <span>${esc(t('settings.sfx_volume'))}: ${Math.round(this.sfx.getVolume() * 100)}%</span>
                <input id="set-vol" type="range" min="0" max="100" value="${Math.round(this.sfx.getVolume() * 100)}" />
              </label>
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input id="set-mute" type="checkbox" ${this.sfx.isMuted() ? 'checked' : ''} />
                <span>${esc(t('settings.sfx_mute'))}</span>
              </label>
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input id="set-reduced" type="checkbox" ${this.reducedMotion ? 'checked' : ''} />
                <span>${esc(t('settings.reduced_motion'))}</span>
              </label>
              <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
                <span>${esc(t('settings.touch_controls'))}</span>
                <select id="set-touch" class="input-select">
                  <option value="auto" ${this.touchMode === 'auto' ? 'selected' : ''}>${esc(t('settings.touch_auto'))}</option>
                  <option value="on" ${this.touchMode === 'on' ? 'selected' : ''}>${esc(t('settings.touch_on'))}</option>
                  <option value="off" ${this.touchMode === 'off' ? 'selected' : ''}>${esc(t('settings.touch_off'))}</option>
                </select>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn btn-sm" id="set-fs">⛶ ${esc(t('settings.fullscreen'))}</button>
                <button class="btn btn-sm" id="set-diag">📊 ${esc(t('menu.export_diag'))}</button>
              </div>
            </div>
          </div>

          <div class="panel">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <h2 class="section-title" style="margin:0;">${esc(t('settings.controls_p1'))}</h2>
              <button class="btn btn-sm" id="set-reset-keys">${esc(t('settings.reset_keys'))}</button>
            </div>
            <div class="key-grid">${renderKeyGrid(0, p1Keys)}</div>
            <h2 class="section-title" style="margin-top:14px;">${esc(t('settings.controls_p2'))}</h2>
            <div class="key-grid">${renderKeyGrid(1, p2Keys)}</div>
          </div>
        </div>
      </div>
    `;

    this.bindLangSwitcher();
    this.root.querySelector('#btn-set-back')?.addEventListener('click', () => {
      this.input.cancelRebind();
      this.rebindingTarget = null;
      this.sfx.playUiClick();
      this.setScreen('menu');
    });
    this.root.querySelector('#set-vol')?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value) / 100;
      this.sfx.setVolume(val);
      this.sfx.unlock();
      this.sfx.playUiClick();
    });
    this.root.querySelector('#set-mute')?.addEventListener('change', (e) => {
      this.sfx.setMuted((e.target as HTMLInputElement).checked);
    });
    this.root.querySelector('#set-reduced')?.addEventListener('change', (e) => {
      this.reducedMotion = (e.target as HTMLInputElement).checked;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('pf_reduced_motion', this.reducedMotion ? '1' : '0');
      }
    });
    this.root.querySelector('#set-touch')?.addEventListener('change', (e) => {
      this.touchMode = (e.target as HTMLSelectElement).value as TouchMode;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('pf_touch_mode', this.touchMode);
      }
    });
    this.root.querySelector('#set-fs')?.addEventListener('click', () => this.toggleFullscreen());
    this.root.querySelector('#set-diag')?.addEventListener('click', () => this.exportDiagnostics());
    this.root.querySelector('#set-reset-keys')?.addEventListener('click', () => {
      this.input.resetBindings();
      this.sfx.playUiClick();
      this.renderSettingsScreen();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-rebind-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.rebindSlot) as 0 | 1;
        const action = btn.dataset.rebindAct as ControlAction;
        this.rebindingTarget = { slot, action };
        this.renderSettingsScreen();
        this.input.startRebind(slot, action, () => {
          this.rebindingTarget = null;
          this.sfx.playUiConfirm();
          this.renderSettingsScreen();
        });
      });
    });
  }

  private renderHowToScreen(): void {
    const t = (k: string) => this.i18n.t(k);
    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="btn btn-sm" id="btn-ht-back">← ${esc(t('menu.back'))}</button>
          <span class="edition-pill">${esc(t('howto.title'))}</span>
          ${this.langSwitcherHtml()}
        </div>
        <div class="panel screen-narrow" style="line-height:1.6;">
          <h2 class="section-title">${esc(t('howto.title'))}</h2>
          <p>${esc(t('howto.basics'))}</p>
          <p>${esc(t('howto.combat'))}</p>
          <p>${esc(t('howto.meter'))}</p>
          <p>${esc(t('howto.mobile'))}</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px;">
            <div class="panel">
              <div style="font-weight:800;color:var(--accent-cyan);margin-bottom:6px;">${esc(t('select.p1'))}</div>
              <div class="hint-text">A / D: ${esc(t('ctrl.left'))} / ${esc(t('ctrl.right'))}</div>
              <div class="hint-text">W / S: ${esc(t('ctrl.up'))} / ${esc(t('ctrl.down'))}</div>
              <div class="hint-text">F / C / G: ${esc(t('ctrl.light'))} / ${esc(t('ctrl.kick'))} / ${esc(t('ctrl.heavy'))}</div>
              <div class="hint-text">H: ${esc(t('ctrl.special'))} • R: ${esc(t('ctrl.block'))}</div>
              <div class="hint-text">E: ${esc(t('ctrl.dash'))} • Q: ${esc(t('ctrl.dodge'))}</div>
            </div>
            <div class="panel">
              <div style="font-weight:800;color:var(--accent-red);margin-bottom:6px;">${esc(t('select.p2'))}</div>
              <div class="hint-text">← / →: ${esc(t('ctrl.left'))} / ${esc(t('ctrl.right'))}</div>
              <div class="hint-text">↑ / ↓: ${esc(t('ctrl.up'))} / ${esc(t('ctrl.down'))}</div>
              <div class="hint-text">J / M / K: ${esc(t('ctrl.light'))} / ${esc(t('ctrl.kick'))} / ${esc(t('ctrl.heavy'))}</div>
              <div class="hint-text">L: ${esc(t('ctrl.special'))} • I: ${esc(t('ctrl.block'))}</div>
              <div class="hint-text">U: ${esc(t('ctrl.dash'))} • O: ${esc(t('ctrl.dodge'))}</div>
            </div>
          </div>
        </div>
      </div>
    `;
    this.bindLangSwitcher();
    this.root.querySelector('#btn-ht-back')?.addEventListener('click', () => {
      this.sfx.playUiClick();
      this.setScreen('menu');
    });
  }

  private renderAboutScreen(): void {
    const t = (k: string) => this.i18n.t(k);
    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="btn btn-sm" id="btn-ab-back">← ${esc(t('menu.back'))}</button>
          <span class="edition-pill">${esc(t('about.title'))}</span>
          ${this.langSwitcherHtml()}
        </div>
        <div class="panel screen-narrow" style="line-height:1.65;">
          <h2 class="section-title">${esc(t('app.title'))} — ${esc(t('app.subtitle'))}</h2>
          <p>${esc(t('about.body'))}</p>
          <p class="hint-text">Version: ${typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0'} • Build: ${typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'local'}</p>
          <button class="btn btn-sm" id="btn-ab-diag">📊 ${esc(t('menu.export_diag'))}</button>
        </div>
      </div>
    `;
    this.bindLangSwitcher();
    this.root.querySelector('#btn-ab-back')?.addEventListener('click', () => {
      this.sfx.playUiClick();
      this.setScreen('menu');
    });
    this.root.querySelector('#btn-ab-diag')?.addEventListener('click', () => this.exportDiagnostics());
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  public buildDiagnosticsReport(): DiagnosticsReport {
    const sorted = [...this.frameTimesMs].sort((a, b) => a - b);
    const avgMs = sorted.length > 0 ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 16.67;
    const p95Ms = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 16.67;
    const avgFps = avgMs > 0 ? Math.min(120, Math.round(1000 / avgMs)) : 60;

    const report: DiagnosticsReport = {
      appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0',
      buildId: typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev',
      generatedAt: new Date().toISOString(),
      environment: {
        userAgent: navigator.userAgent.slice(0, 120),
        platform: navigator.platform || 'unknown',
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        deployTarget: this.isPages ? 'pages' : 'lan',
      },
      performance: {
        avgFps,
        frameTimeMsAvg: Number(avgMs.toFixed(2)),
        frameTimeMsP95: Number(p95Ms.toFixed(2)),
        assetLoadTimeMs: this.assets?.loadTimeMs ?? 0,
        latencyMsAvg: this.lanClient?.getAverageLatency() ?? 0,
        latencyMsMax: this.lanClient?.maxRttMs ?? 0,
        syncCorrections: this.lanClient?.syncCorrections ?? 0,
      },
      errors: [...this.appErrors],
    };

    if (this.latestState) {
      const st = this.latestState;
      report.match = {
        gameMode: this.gameMode,
        matchId: st.matchId,
        fighters: [st.fighters[0].id, st.fighters[1].id],
        arenaId: st.arenaId,
        durationSeconds: Number(((performance.now() - this.matchStartWallMs) / 1000).toFixed(1)),
        winnerSlot: st.winnerSlot,
        endReason: st.endReason,
        fighterStats: [{ ...st.fighters[0].stats }, { ...st.fighters[1].stats }],
      };
    }

    return report;
  }

  private exportDiagnostics(): void {
    const report = this.buildDiagnosticsReport();
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pixel-fights-diagnostics-${Date.now()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
