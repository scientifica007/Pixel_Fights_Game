import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AIController } from '../shared/ai/ai-controller.js';
import { CombatEngine } from '../shared/combat-engine/engine.js';
import {
  ReplayPlayer,
  ReplayRecorder,
  validateReplayData,
  verifyReplayDeterminism,
} from '../shared/replay/replay.js';
import { ServerLogger } from '../server/logger.js';
import { ReplayStore } from '../server/replay-store.js';

describe('Replay Recording, Persistence & Deterministic Playback', () => {
  it('records a complete match, saves/loads via ReplayStore, and reproduces bit-for-bit identical checkpoints', () => {
    const config = {
      matchId: 'rep_det_001',
      seed: 987654321,
      arenaId: 'frozen_summit' as const,
      fighters: ['zephyr', 'fenrir'] as ['zephyr', 'fenrir'],
      nicknames: ['Alice', 'Bob'] as [string, string],
      roundTimeSeconds: 45,
      roundsToWin: 2,
    };

    const engine = new CombatEngine(config);
    const recorder = new ReplayRecorder(config);
    const ai0 = new AIController(0, 'hard', 111);
    const ai1 = new AIController(1, 'normal', 222);

    while (engine.state.phase !== 'match_end' && engine.state.tick < 60 * 150) {
      const i0 = ai0.nextInput(engine.state);
      const i1 = ai1.nextInput(engine.state);
      const evs = engine.step(i0, i1);
      recorder.recordTick(engine.state.tick, i0, i1, engine, evs);
    }

    expect(engine.state.phase).toBe('match_end');
    const replay = recorder.finalize(engine);
    expect(validateReplayData(replay).valid).toBe(true);

    // Save & load via gzipped ReplayStore
    const tmpDir = mkdtempSync(join(tmpdir(), 'pf-replays-'));
    try {
      const store = new ReplayStore(tmpDir, new ServerLogger());
      const savedPath = store.saveReplay(replay);
      expect(savedPath).not.toBeNull();

      const list = store.listReplays();
      expect(list.length).toBe(1);
      expect(list[0].matchId).toBe('rep_det_001');

      const loaded = store.loadReplay('rep_det_001');
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) return;

      // Verify 100% deterministic checkpoint & winner match!
      const det = verifyReplayDeterminism(loaded.data);
      expect(det.checkedCheckpoints).toBeGreaterThan(2);
      expect(det.mismatches).toBe(0);
      expect(det.winnerMatches).toBe(true);
      expect(det.deterministic).toBe(true);

      // Test ReplayPlayer controls (step + restart)
      const player = new ReplayPlayer(loaded.data);
      for (let i = 0; i < 100; i++) player.stepOneTick();
      expect(player.engine.state.tick).toBe(100);
      player.restart();
      expect(player.engine.state.tick).toBe(0);

      // Delete replay
      expect(store.deleteReplay('rep_det_001')).toBe(true);
      expect(store.listReplays().length).toBe(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('gracefully rejects corrupted replay files', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'pf-replays-bad-'));
    try {
      writeFileSync(join(tmpDir, 'bad_replay_01.json.gz'), Buffer.from('not-valid-gzip-data'));
      writeFileSync(join(tmpDir, 'bad_replay_02.json'), JSON.stringify({ broken: true }));

      const store = new ReplayStore(tmpDir, new ServerLogger());
      expect(store.loadReplay('bad_replay_01').ok).toBe(false);
      expect(store.loadReplay('bad_replay_02').ok).toBe(false);
      expect(store.listReplays()).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
