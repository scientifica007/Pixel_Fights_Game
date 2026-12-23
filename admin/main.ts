import './styles.css';
import { loadAllGameAssets, type LoadedAssets } from '@client/renderer/assets.js';
import { FightRenderer } from '@client/renderer/canvas-renderer.js';
import { ReplayPlayer, verifyReplayDeterminism } from '@shared/replay/replay.js';
import { TICK_RATE, type MatchState, type ReplayData } from '@shared/types/index.js';

interface AdminStatusPayload {
  status: string;
  version: string;
  internetRequired: boolean;
  lanPort: number;
  primaryIp: string | null;
  interfaces: Array<{ name: string; address: string }>;
  gameUrl: string;
  adminUrl: string;
  qrSvg: string;
  config: {
    maxPlayers: number;
    maxRooms: number;
    acceptingPlayers: boolean;
    recordingEnabled: boolean;
  };
  counts: {
    connectedPlayers: number;
    totalKnownPlayers: number;
    waitingPlayers: number;
    availableRooms: number;
    activeMatches: number;
    errorCount: number;
  };
  metrics: {
    uptimeSeconds: number;
    cpuPercent: number;
    ramRssMb: number;
    ramHeapUsedMb: number;
    eventLoopDelayMs: number;
    tickDurationMsAvg: number;
    tickDurationMsMax: number;
    messagesPerSecond: number;
    bytesPerSecond: number;
    droppedConnections: number;
    completedMatches: number;
  };
  players: Array<{
    playerId: string;
    nickname: string;
    remoteIp: string;
    roomId: string | null;
    connected: boolean;
    connectedSeconds: number;
  }>;
  rooms: Array<{
    roomId: string;
    roomName: string;
    arenaId: string;
    status: string;
    players: Array<{ nickname: string; fighterId: string; ready: boolean }>;
    spectatorCount: number;
    matchId: string | null;
  }>;
  activeMatches: Array<{
    matchId: string;
    roomId: string;
    roomName: string;
    arenaId: string;
    fighters: [string, string];
    nicknames: [string, string];
    round: number;
    phase: string;
    hp: [number, number];
    maxHp: [number, number];
    roundsWon: [number, number];
    spectatorCount: number;
  }>;
  logs: Array<{ time: string; level: string; scope: string; message: string }>;
}

interface ReplayListItem {
  matchId: string;
  recordedAt: string;
  engineVersion: string;
  fighters: [string, string];
  nicknames: [string, string];
  arenaId: string;
  durationSeconds: number;
  winnerSlot: 0 | 1 | null;
  endReason: string | null;
  fileSizeBytes: number;
}

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class AdminDashboardApp {
  private readonly root: HTMLElement;
  private readonly token: string;
  private assets: LoadedAssets | null = null;
  private ws: WebSocket | null = null;
  private status: AdminStatusPayload | null = null;
  private replays: ReplayListItem[] = [];

  // Spectator state
  private viewMode: 1 | 2 | 4 = 1;
  private watchedRoomIds: string[] = [];
  private latestStates = new Map<string, MatchState>();
  private renderers = new Map<string, FightRenderer>();
  private lastSpecDrawMs = 0;

  // Replay playback state
  private replayPlayer: ReplayPlayer | null = null;
  private replayRenderer: FightRenderer | null = null;
  private replayDetInfo = '';
  private replayAccMs = 0;
  private lastRafMs = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="pf-admin-token"]');
    this.token = meta?.content ?? '';
  }

  public async init(): Promise<void> {
    this.root.innerHTML = `<div class="admin-wrap"><div class="card">Loading PIXEL FIGHTS Administration Center...</div></div>`;
    try {
      this.assets = await loadAllGameAssets();
    } catch {
      // continue even if assets fail
    }
    this.buildShell();
    await Promise.all([this.fetchStatus(), this.fetchReplays()]);
    this.connectAdminWs();
    this.startRenderLoop();
  }

  private async api(path: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {};
    if (method !== 'GET') {
      headers['X-Admin-Token'] = this.token;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
    }
    return fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  private async fetchStatus(): Promise<void> {
    const res = await this.api('/api/status');
    if (res.ok) {
      this.status = (await res.json()) as AdminStatusPayload;
      this.updateDashboardDom();
    }
  }

  private async fetchReplays(): Promise<void> {
    const res = await this.api('/api/replays');
    if (res.ok) {
      const json = (await res.json()) as { replays: ReplayListItem[] };
      this.replays = json.replays;
      this.renderReplaysTable();
    }
  }

  private connectAdminWs(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/admin-ws?token=${encodeURIComponent(this.token)}`);
    this.ws = ws;

    ws.onopen = () => {
      this.syncSubscriptions();
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as
          | { type: 'admin_status'; data: AdminStatusPayload }
          | { type: 'spectator_state'; roomId: string; matchId: string; state: MatchState };
        if (msg.type === 'admin_status') {
          const prevCount = this.status?.activeMatches.length ?? 0;
          this.status = msg.data;
          this.updateDashboardDom();
          if (msg.data.activeMatches.length !== prevCount) {
            void this.fetchReplays();
          }
        } else if (msg.type === 'spectator_state') {
          this.latestStates.set(msg.roomId, msg.state);
        }
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      setTimeout(() => this.connectAdminWs(), 2500);
    };
  }

  private syncSubscriptions(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'subscribe', roomIds: this.watchedRoomIds }));
  }

  private buildShell(): void {
    this.root.innerHTML = `
      <header class="admin-header">
        <div>
          <h1 class="admin-title">PIXEL FIGHTS — ADMINISTRATION CENTER</h1>
          <div style="font-size:0.78rem;color:var(--muted);">Loopback Only (127.0.0.1) • Authoritative LAN Host Control</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="pill" id="adm-status-pill">RUNNING</span>
          <span class="pill" id="adm-offline-pill">INTERNET REQUIRED: NO</span>
          <button class="btn" id="btn-export-diag">📊 Export Diagnostics JSON</button>
          <button class="btn btn-danger" id="btn-shutdown">⏻ Safe Shutdown</button>
        </div>
      </header>

      <main class="admin-wrap">
        <div class="grid-top">
          <section class="card">
            <h2><span>Server Metrics & Health</span> <span id="adm-ver" style="font-size:0.76rem;color:var(--muted);"></span></h2>
            <div class="metric-grid" id="adm-metrics"></div>
            <div style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <label style="font-size:0.82rem;">Max Players:
                <input id="cfg-max-players" type="number" min="2" max="64" value="16" style="width:62px;background:#0a0f1d;color:#fff;border:1px solid var(--border);border-radius:4px;padding:3px 6px;" />
              </label>
              <button class="btn" id="btn-save-max">Apply</button>
              <button class="btn" id="btn-toggle-accept">Accepting Players: ON</button>
              <button class="btn" id="btn-toggle-rec">Match Recording: ON</button>
            </div>
          </section>

          <section class="card">
            <h2>LAN Connection & QR Code</h2>
            <div class="qr-box">
              <div class="qr-svg" id="adm-qr"></div>
              <div id="adm-net-info" style="font-size:0.84rem;flex:1;min-width:160px;"></div>
            </div>
          </section>
        </div>

        <section class="card">
          <h2>
            <span>📺 Live Spectator Stage</span>
            <span style="display:flex;gap:6px;">
              <button class="btn btn-active" data-spec-mode="1">1 Full View</button>
              <button class="btn" data-spec-mode="2">2 Side-by-Side</button>
              <button class="btn" data-spec-mode="4">4 Grid (2×2)</button>
            </span>
          </h2>
          <div id="adm-spectator-host" class="spectator-grid mode-1"></div>
        </section>

        <div class="grid-2">
          <section class="card">
            <h2>Active Matches</h2>
            <div id="adm-matches-table"></div>
          </section>
          <section class="card">
            <h2>Rooms</h2>
            <div id="adm-rooms-table"></div>
          </section>
        </div>

        <div class="grid-2">
          <section class="card">
            <h2>Connected Players</h2>
            <div id="adm-players-table"></div>
          </section>
          <section class="card">
            <h2>Server Logs <span id="adm-err-badge" class="pill" style="font-size:0.7rem;">0 errors</span></h2>
            <div class="log-box" id="adm-logs"></div>
          </section>
        </div>

        <section class="card">
          <h2><span>🎬 Match Replays</span> <button class="btn" id="btn-refresh-replays">↻ Refresh</button></h2>
          <div id="adm-replay-player-host" style="display:none;margin-bottom:14px;">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
              <button class="btn btn-primary" id="rp-play-pause">⏸ Pause</button>
              <button class="btn" id="rp-restart">⏮ Restart</button>
              <button class="btn" data-rp-speed="0.5">0.5x</button>
              <button class="btn btn-active" data-rp-speed="1">1x</button>
              <button class="btn" data-rp-speed="2">2x</button>
              <button class="btn btn-danger" id="rp-close">✕ Close Player</button>
              <span id="rp-status" style="font-family:var(--mono);font-size:0.78rem;color:var(--gold);"></span>
            </div>
            <canvas id="rp-canvas" class="spectator-canvas" style="max-width:760px;"></canvas>
          </div>
          <div id="adm-replays-table"></div>
        </section>
      </main>
    `;

    this.root.querySelectorAll<HTMLButtonElement>('[data-spec-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.viewMode = Number(btn.dataset.specMode) as 1 | 2 | 4;
        this.root.querySelectorAll('[data-spec-mode]').forEach((b) => b.classList.remove('btn-active'));
        btn.classList.add('btn-active');
        this.rebuildSpectatorGrid();
      });
    });

    this.root.querySelector('#btn-save-max')?.addEventListener('click', async () => {
      const val = Number(this.root.querySelector<HTMLInputElement>('#cfg-max-players')?.value ?? 16);
      await this.api('/api/config', 'POST', { maxPlayers: val });
      await this.fetchStatus();
    });

    this.root.querySelector('#btn-toggle-accept')?.addEventListener('click', async () => {
      const cur = this.status?.config.acceptingPlayers ?? true;
      await this.api('/api/config', 'POST', { acceptingPlayers: !cur });
      await this.fetchStatus();
    });

    this.root.querySelector('#btn-toggle-rec')?.addEventListener('click', async () => {
      const cur = this.status?.config.recordingEnabled ?? true;
      await this.api('/api/config', 'POST', { recordingEnabled: !cur });
      await this.fetchStatus();
    });

    this.root.querySelector('#btn-export-diag')?.addEventListener('click', async () => {
      const res = await this.api('/api/diagnostics');
      if (!res.ok) return;
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pixel-fights-server-diagnostics-${Date.now()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    this.root.querySelector('#btn-shutdown')?.addEventListener('click', async () => {
      if (!confirm('Safely stop the PIXEL FIGHTS LAN Server? Active matches will be finalized.')) return;
      await this.api('/api/shutdown', 'POST');
      const pill = this.root.querySelector('#adm-status-pill');
      if (pill) {
        pill.textContent = 'SHUTTING DOWN';
        pill.classList.add('pill-warn');
      }
    });

    this.root.querySelector('#btn-refresh-replays')?.addEventListener('click', () => void this.fetchReplays());
    this.root.querySelector('#rp-play-pause')?.addEventListener('click', () => {
      if (!this.replayPlayer) return;
      this.replayPlayer.paused = !this.replayPlayer.paused;
      const btn = this.root.querySelector('#rp-play-pause');
      if (btn) btn.textContent = this.replayPlayer.paused ? '▶ Play' : '⏸ Pause';
    });
    this.root.querySelector('#rp-restart')?.addEventListener('click', () => {
      this.replayPlayer?.restart();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rp-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.replayPlayer) return;
        this.replayPlayer.speed = Number(btn.dataset.rpSpeed) || 1;
        this.root.querySelectorAll('[data-rp-speed]').forEach((b) => b.classList.remove('btn-active'));
        btn.classList.add('btn-active');
      });
    });
    this.root.querySelector('#rp-close')?.addEventListener('click', () => {
      this.replayPlayer = null;
      const host = this.root.querySelector<HTMLElement>('#adm-replay-player-host');
      if (host) host.style.display = 'none';
    });
  }

  private updateDashboardDom(): void {
    const s = this.status;
    if (!s) return;

    const verEl = this.root.querySelector('#adm-ver');
    if (verEl) verEl.textContent = `v${s.version} • Uptime ${s.metrics.uptimeSeconds}s`;

    const metricsEl = this.root.querySelector('#adm-metrics');
    if (metricsEl) {
      const m = s.metrics;
      const c = s.counts;
      const box = (label: string, val: string) =>
        `<div class="metric-box"><div class="label">${label}</div><div class="val">${val}</div></div>`;
      metricsEl.innerHTML = [
        box('Connected Players', `${c.connectedPlayers} / ${s.config.maxPlayers}`),
        box('Waiting Players', String(c.waitingPlayers)),
        box('Active Rooms', `${c.availableRooms} / ${s.config.maxRooms}`),
        box('Active Matches', String(c.activeMatches)),
        box('Completed Matches', String(m.completedMatches)),
        box('CPU Usage', `${m.cpuPercent}%`),
        box('RAM (RSS / Heap)', `${m.ramRssMb} / ${m.ramHeapUsedMb} MB`),
        box('Tick Avg / Max', `${m.tickDurationMsAvg} / ${m.tickDurationMsMax} ms`),
        box('Event Loop Delay', `${m.eventLoopDelayMs} ms`),
        box('Traffic', `${m.messagesPerSecond} msg/s (${(m.bytesPerSecond / 1024).toFixed(1)} KB/s)`),
      ].join('');
    }

    const btnAcc = this.root.querySelector('#btn-toggle-accept');
    if (btnAcc) btnAcc.textContent = `Accepting Players: ${s.config.acceptingPlayers ? 'ON' : 'PAUSED'}`;
    const btnRec = this.root.querySelector('#btn-toggle-rec');
    if (btnRec) btnRec.textContent = `Match Recording: ${s.config.recordingEnabled ? 'ON' : 'OFF'}`;

    const qrEl = this.root.querySelector('#adm-qr');
    if (qrEl && qrEl.innerHTML === '') qrEl.innerHTML = s.qrSvg;

    const netEl = this.root.querySelector('#adm-net-info');
    if (netEl) {
      const extraIfaces = s.interfaces
        .map((i) => `<div>• <code>${esc(i.name)}</code>: <code>http://${esc(i.address)}:${s.lanPort}</code></div>`)
        .join('');
      netEl.innerHTML = `
        <div style="margin-bottom:6px;"><strong>Game URL (Wi-Fi):</strong><br/><code style="color:var(--gold);font-size:0.95rem;">${esc(s.gameUrl)}</code></div>
        <div style="margin-bottom:6px;"><strong>Admin URL (Local):</strong><br/><code>${esc(s.adminUrl)}</code></div>
        <div style="font-size:0.76rem;color:var(--muted);">Detected Interfaces:${extraIfaces || ' Loopback only'}</div>
      `;
    }

    // Active Matches table
    const mt = this.root.querySelector('#adm-matches-table');
    if (mt) {
      if (s.activeMatches.length === 0) {
        mt.innerHTML = `<div style="color:var(--muted);font-size:0.84rem;">No active matches right now.</div>`;
      } else {
        mt.innerHTML = `<table><thead><tr><th>Match</th><th>Fighters</th><th>Round</th><th>Actions</th></tr></thead><tbody>
          ${s.activeMatches
            .map(
              (m) => `<tr>
                <td><strong>${esc(m.roomName)}</strong><br/><small style="color:var(--muted);">${esc(m.nicknames[0])} vs ${esc(m.nicknames[1])}</small></td>
                <td>${esc(m.fighters[0].toUpperCase())} vs ${esc(m.fighters[1].toUpperCase())}</td>
                <td>R${m.round} (${m.roundsWon[0]}-${m.roundsWon[1]})</td>
                <td style="display:flex;gap:5px;">
                  <button class="btn btn-primary" data-watch-room="${esc(m.roomId)}">👁 Watch</button>
                  <button class="btn btn-danger" data-term-match="${esc(m.matchId)}">End</button>
                </td>
              </tr>`,
            )
            .join('')}
        </tbody></table>`;
        mt.querySelectorAll<HTMLButtonElement>('[data-watch-room]').forEach((b) => {
          b.addEventListener('click', () => {
            this.focusRoom(b.dataset.watchRoom!);
          });
        });
        mt.querySelectorAll<HTMLButtonElement>('[data-term-match]').forEach((b) => {
          b.addEventListener('click', async () => {
            await this.api(`/api/matches/${encodeURIComponent(b.dataset.termMatch!)}/terminate`, 'POST');
            await this.fetchStatus();
          });
        });
      }
    }

    // Rooms table
    const rt = this.root.querySelector('#adm-rooms-table');
    if (rt) {
      if (s.rooms.length === 0) {
        rt.innerHTML = `<div style="color:var(--muted);font-size:0.84rem;">No active rooms.</div>`;
      } else {
        rt.innerHTML = `<table><thead><tr><th>Room</th><th>Players</th><th>Status</th><th>Action</th></tr></thead><tbody>
          ${s.rooms
            .map(
              (r) => `<tr>
                <td>${esc(r.roomName)} <small style="color:var(--muted);">(${esc(r.roomId)})</small></td>
                <td>${r.players.map((p) => esc(p.nickname)).join(' vs ') || '-'}</td>
                <td>${esc(r.status)}</td>
                <td><button class="btn btn-danger" data-close-room="${esc(r.roomId)}">Close</button></td>
              </tr>`,
            )
            .join('')}
        </tbody></table>`;
        rt.querySelectorAll<HTMLButtonElement>('[data-close-room]').forEach((b) => {
          b.addEventListener('click', async () => {
            await this.api(`/api/rooms/${encodeURIComponent(b.dataset.closeRoom!)}/close`, 'POST');
            await this.fetchStatus();
          });
        });
      }
    }

    // Players table
    const pt = this.root.querySelector('#adm-players-table');
    if (pt) {
      if (s.players.length === 0) {
        pt.innerHTML = `<div style="color:var(--muted);font-size:0.84rem;">No connected players.</div>`;
      } else {
        pt.innerHTML = `<table><thead><tr><th>Nickname</th><th>IP</th><th>Room</th><th>Action</th></tr></thead><tbody>
          ${s.players
            .map(
              (p) => `<tr>
                <td>${esc(p.nickname)} ${p.connected ? '🟢' : '🟠'}</td>
                <td><code>${esc(p.remoteIp)}</code></td>
                <td>${esc(p.roomId ?? 'Lobby')}</td>
                <td><button class="btn btn-danger" data-kick-player="${esc(p.playerId)}">Kick</button></td>
              </tr>`,
            )
            .join('')}
        </tbody></table>`;
        pt.querySelectorAll<HTMLButtonElement>('[data-kick-player]').forEach((b) => {
          b.addEventListener('click', async () => {
            await this.api(`/api/players/${encodeURIComponent(b.dataset.kickPlayer!)}/kick`, 'POST');
            await this.fetchStatus();
          });
        });
      }
    }

    // Logs
    const errBadge = this.root.querySelector('#adm-err-badge');
    if (errBadge) {
      errBadge.textContent = `${s.counts.errorCount} errors`;
      errBadge.classList.toggle('pill-warn', s.counts.errorCount > 0);
    }
    const logEl = this.root.querySelector('#adm-logs');
    if (logEl) {
      logEl.innerHTML = s.logs
        .slice(-40)
        .reverse()
        .map(
          (l) =>
            `<div class="log-line ${l.level === 'warn' ? 'log-warn' : l.level === 'error' ? 'log-error' : ''}">[${l.time.slice(11, 19)}] [${esc(l.scope)}] ${esc(l.message)}</div>`,
        )
        .join('');
    }

    // Auto-populate spectator grid if active matches exist and none selected yet
    const activeIds = s.activeMatches.map((m) => m.roomId);
    const nextWatched = this.watchedRoomIds.filter((id) => activeIds.includes(id));
    for (const id of activeIds) {
      if (nextWatched.length >= this.viewMode) break;
      if (!nextWatched.includes(id)) nextWatched.push(id);
    }
    if (nextWatched.join(',') !== this.watchedRoomIds.join(',')) {
      this.watchedRoomIds = nextWatched;
      this.rebuildSpectatorGrid();
    }
  }

  private focusRoom(roomId: string): void {
    this.viewMode = 1;
    this.watchedRoomIds = [roomId];
    this.root.querySelectorAll('[data-spec-mode]').forEach((b) => {
      b.classList.toggle('btn-active', (b as HTMLElement).dataset.specMode === '1');
    });
    this.rebuildSpectatorGrid();
  }

  private rebuildSpectatorGrid(): void {
    const host = this.root.querySelector<HTMLElement>('#adm-spectator-host');
    if (!host) return;
    host.className = `spectator-grid mode-${this.viewMode}`;
    this.renderers.clear();

    const activeIds = this.status?.activeMatches.map((m) => m.roomId) ?? [];
    const targetIds = this.watchedRoomIds.filter((id) => activeIds.includes(id)).slice(0, this.viewMode);
    for (const id of activeIds) {
      if (targetIds.length >= this.viewMode) break;
      if (!targetIds.includes(id)) targetIds.push(id);
    }
    this.watchedRoomIds = targetIds;
    this.syncSubscriptions();

    if (targetIds.length === 0) {
      host.innerHTML = `<div style="padding:28px;text-align:center;color:var(--muted);background:#080c17;border-radius:6px;">Waiting for an active LAN match to spectate live...</div>`;
      return;
    }

    host.innerHTML = targetIds
      .map((rid) => {
        const info = this.status?.activeMatches.find((m) => m.roomId === rid);
        const label = info
          ? `${info.roomName} — ${info.fighters[0].toUpperCase()} vs ${info.fighters[1].toUpperCase()} (${info.nicknames[0]} vs ${info.nicknames[1]})`
          : rid;
        return `
          <div class="spectator-slot" data-enlarge="${esc(rid)}" title="Click to enlarge">
            <div class="spectator-slot-bar">
              <span>🔴 LIVE • ${esc(label)}</span>
              <span>${this.viewMode > 1 ? '🔍 Click to enlarge' : 'Full View'}</span>
            </div>
            <canvas class="spectator-canvas" id="spec-cv-${esc(rid)}"></canvas>
          </div>
        `;
      })
      .join('');

    if (this.assets) {
      for (const rid of targetIds) {
        const cv = host.querySelector<HTMLCanvasElement>(`#spec-cv-${CSS.escape(rid)}`);
        if (cv) {
          this.renderers.set(rid, new FightRenderer(cv, this.assets));
        }
      }
    }

    host.querySelectorAll<HTMLElement>('[data-enlarge]').forEach((slotEl) => {
      slotEl.addEventListener('click', () => {
        if (this.viewMode > 1) {
          this.focusRoom(slotEl.dataset.enlarge!);
        }
      });
    });
  }

  private renderReplaysTable(): void {
    const host = this.root.querySelector('#adm-replays-table');
    if (!host) return;
    if (this.replays.length === 0) {
      host.innerHTML = `<div style="color:var(--muted);font-size:0.84rem;">No recorded matches yet. Completed LAN matches appear here automatically when recording is ON.</div>`;
      return;
    }
    host.innerHTML = `<table><thead><tr><th>Date</th><th>Players & Fighters</th><th>Result</th><th>Duration</th><th>Actions</th></tr></thead><tbody>
      ${this.replays
        .map((r) => {
          const winner = r.winnerSlot === null ? 'DRAW' : `${r.nicknames[r.winnerSlot]} (${r.fighters[r.winnerSlot].toUpperCase()})`;
          return `<tr>
            <td>${esc(r.recordedAt.replace('T', ' ').slice(0, 19))}</td>
            <td><strong>${esc(r.nicknames[0])}</strong> (${esc(r.fighters[0].toUpperCase())}) vs <strong>${esc(r.nicknames[1])}</strong> (${esc(r.fighters[1].toUpperCase())})</td>
            <td>${esc(winner)}</td>
            <td>${r.durationSeconds}s (${(r.fileSizeBytes / 1024).toFixed(1)} KB)</td>
            <td style="display:flex;gap:5px;flex-wrap:wrap;">
              <button class="btn btn-primary" data-play-rp="${esc(r.matchId)}">▶ Play</button>
              <button class="btn" data-export-rp="${esc(r.matchId)}">⬇ JSON</button>
              <button class="btn btn-danger" data-del-rp="${esc(r.matchId)}">Delete</button>
            </td>
          </tr>`;
        })
        .join('')}
    </tbody></table>`;

    host.querySelectorAll<HTMLButtonElement>('[data-play-rp]').forEach((b) => {
      b.addEventListener('click', () => void this.openReplay(b.dataset.playRp!));
    });
    host.querySelectorAll<HTMLButtonElement>('[data-export-rp]').forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.dataset.exportRp!;
        const res = await this.api(`/api/replays/${encodeURIComponent(id)}`);
        if (!res.ok) return;
        const text = await res.text();
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pixel-fights-replay-${id}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    });
    host.querySelectorAll<HTMLButtonElement>('[data-del-rp]').forEach((b) => {
      b.addEventListener('click', async () => {
        await this.api(`/api/replays/${encodeURIComponent(b.dataset.delRp!)}`, 'DELETE');
        await this.fetchReplays();
      });
    });
  }

  private async openReplay(matchId: string): Promise<void> {
    const res = await this.api(`/api/replays/${encodeURIComponent(matchId)}`);
    if (!res.ok) return;
    const data = (await res.json()) as ReplayData;
    const check = verifyReplayDeterminism(data);
    this.replayDetInfo = check.deterministic
      ? `Verified Deterministic (${check.checkedCheckpoints} checkpoints)`
      : `Checkpoint mismatch (${check.mismatches})`;

    this.replayPlayer = new ReplayPlayer(data);
    this.replayAccMs = 0;

    const host = this.root.querySelector<HTMLElement>('#adm-replay-player-host');
    const cv = this.root.querySelector<HTMLCanvasElement>('#rp-canvas');
    if (host) host.style.display = 'block';
    if (cv && this.assets) {
      this.replayRenderer = new FightRenderer(cv, this.assets);
    }
    const playBtn = this.root.querySelector('#rp-play-pause');
    if (playBtn) playBtn.textContent = '⏸ Pause';
  }

  private startRenderLoop(): void {
    this.lastRafMs = performance.now();
    const tick = (now: number) => {
      requestAnimationFrame(tick);
      if (document.hidden) {
        this.lastRafMs = now;
        return;
      }
      const dt = Math.min(80, now - this.lastRafMs);
      this.lastRafMs = now;

      // Throttle spectator thumbnail rendering cleanly (60 FPS for 1 view, 30 FPS for 2, 20 FPS for 4)
      const minInterval = this.viewMode === 1 ? 15 : this.viewMode === 2 ? 32 : 48;
      if (now - this.lastSpecDrawMs >= minInterval) {
        this.lastSpecDrawMs = now;
        for (const [rid, rend] of this.renderers.entries()) {
          const st = this.latestStates.get(rid);
          if (st) {
            rend.render(st, { compactHud: this.viewMode === 4, reducedMotion: this.viewMode > 1 });
          }
        }
      }

      // Replay player fixed-step playback
      if (this.replayPlayer && this.replayRenderer) {
        if (!this.replayPlayer.paused && !this.replayPlayer.isFinished()) {
          this.replayAccMs += dt * this.replayPlayer.speed;
          const stepMs = 1000 / TICK_RATE;
          let steps = 0;
          while (this.replayAccMs >= stepMs && steps < 6 && !this.replayPlayer.isFinished()) {
            this.replayPlayer.stepOneTick();
            this.replayAccMs -= stepMs;
            steps += 1;
          }
        }
        this.replayRenderer.render(this.replayPlayer.engine.state);
        const stEl = this.root.querySelector('#rp-status');
        if (stEl) {
          const pct = Math.round(this.replayPlayer.getProgress() * 100);
          stEl.textContent = `${pct}% • ${this.replayDetInfo}${this.replayPlayer.versionWarning ? ' • ' + this.replayPlayer.versionWarning : ''}`;
        }
      }
    };
    requestAnimationFrame(tick);
  }
}

const root = document.getElementById('admin-app');
if (root) {
  const app = new AdminDashboardApp(root);
  void app.init();
}
