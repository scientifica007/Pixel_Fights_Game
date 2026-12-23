import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { validateReplayData } from '../shared/replay/replay.js';
import { TICK_RATE, type ArenaId, type FighterId, type ReplayData } from '../shared/types/index.js';
import type { ServerLogger } from './logger.js';

export interface ReplaySummary {
  matchId: string;
  recordedAt: string;
  engineVersion: string;
  fighters: [FighterId, FighterId];
  nicknames: [string, string];
  arenaId: ArenaId;
  durationSeconds: number;
  winnerSlot: 0 | 1 | null;
  endReason: ReplayData['endReason'];
  fileSizeBytes: number;
}

const MAX_REPLAY_FILES = 50;
const MAX_REPLAY_TOTAL_BYTES = 50 * 1024 * 1024;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export class ReplayStore {
  private readonly dir: string;
  private readonly logger: ServerLogger;

  constructor(dir: string, logger: ServerLogger) {
    this.dir = dir;
    this.logger = logger;
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  public saveReplay(data: ReplayData): string | null {
    if (!SAFE_ID_RE.test(data.matchId)) {
      this.logger.warn('replay', `Rejected invalid replay matchId: ${data.matchId}`);
      return null;
    }
    try {
      const json = JSON.stringify(data);
      const gz = gzipSync(Buffer.from(json, 'utf8'));
      const filePath = join(this.dir, `${data.matchId}.json.gz`);
      writeFileSync(filePath, gz);
      this.enforceRetention();
      this.logger.info('replay', `Saved replay ${data.matchId} (${gz.length} bytes)`);
      return filePath;
    } catch (err) {
      this.logger.error('replay', `Failed to save replay ${data.matchId}: ${String(err)}`);
      return null;
    }
  }

  public loadReplay(matchId: string): { ok: true; data: ReplayData } | { ok: false; error: string } {
    if (!SAFE_ID_RE.test(matchId)) {
      return { ok: false, error: 'Invalid matchId format' };
    }
    const gzPath = join(this.dir, `${matchId}.json.gz`);
    const jsonPath = join(this.dir, `${matchId}.json`);
    const target = existsSync(gzPath) ? gzPath : existsSync(jsonPath) ? jsonPath : null;
    if (!target) {
      return { ok: false, error: 'Replay not found' };
    }

    try {
      const buf = readFileSync(target);
      const text = target.endsWith('.gz') ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
      const parsed = JSON.parse(text) as unknown;
      const check = validateReplayData(parsed);
      if (!check.valid || !check.data) {
        return { ok: false, error: check.error ?? 'Corrupted replay file' };
      }
      return { ok: true, data: check.data };
    } catch (err) {
      return { ok: false, error: `Corrupted replay file: ${String(err)}` };
    }
  }

  public listReplays(): ReplaySummary[] {
    if (!existsSync(this.dir)) return [];
    const files = readdirSync(this.dir).filter((f) => f.endsWith('.json.gz') || f.endsWith('.json'));
    const out: ReplaySummary[] = [];

    for (const f of files) {
      const matchId = f.replace(/\.json(\.gz)?$/, '');
      if (!SAFE_ID_RE.test(matchId)) continue;
      const loaded = this.loadReplay(matchId);
      if (!loaded.ok) {
        this.logger.warn('replay', `Skipping corrupted replay ${f}: ${loaded.error}`);
        continue;
      }
      const st = statSync(join(this.dir, f));
      const d = loaded.data;
      out.push({
        matchId: d.matchId,
        recordedAt: d.recordedAt,
        engineVersion: d.engineVersion,
        fighters: d.config.fighters,
        nicknames: d.config.nicknames,
        arenaId: d.config.arenaId,
        durationSeconds: Number((d.durationTicks / TICK_RATE).toFixed(1)),
        winnerSlot: d.winnerSlot,
        endReason: d.endReason,
        fileSizeBytes: st.size,
      });
    }

    out.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    return out;
  }

  public deleteReplay(matchId: string): boolean {
    if (!SAFE_ID_RE.test(matchId)) return false;
    let deleted = false;
    for (const ext of ['.json.gz', '.json']) {
      const p = join(this.dir, `${matchId}${ext}`);
      if (existsSync(p)) {
        unlinkSync(p);
        deleted = true;
      }
    }
    if (deleted) {
      this.logger.info('replay', `Deleted replay ${matchId}`);
    }
    return deleted;
  }

  private enforceRetention(): void {
    const files = readdirSync(this.dir)
      .filter((f) => f.endsWith('.json.gz') || f.endsWith('.json'))
      .map((f) => {
        const full = join(this.dir, f);
        const st = statSync(full);
        return { full, mtimeMs: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    let totalBytes = 0;
    for (let i = 0; i < files.length; i++) {
      totalBytes += files[i].size;
      if (i >= MAX_REPLAY_FILES || totalBytes > MAX_REPLAY_TOTAL_BYTES) {
        try {
          unlinkSync(files[i].full);
        } catch {
          // ignore
        }
      }
    }
  }
}
