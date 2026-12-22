import { describe, expect, it } from 'vitest';
import { ReplayRecorder, runReplay } from '../src/sim/replay';
import { MAX_REPLAY_BYTES } from '../src/shared/scoreRules';
import { verifyReplay } from '../src/shared/verifyReplay';
import { TRACKS } from '../src/track/tracks';
import { recordTimeTrial } from './timeTrial';

const meadow = TRACKS[0]!;
const run = recordTimeTrial(meadow);

describe('input replays', () => {
  it('re-simulating a recorded time trial reproduces its lap times exactly', () => {
    expect(run.replay.runs.some((_, i, runs) => i % 3 === 1 && (runs[i]! & 8) !== 0)).toBe(true); // used a boost box
    // compact enough to send with a score
    expect(JSON.stringify(run.replay).length).toBeLessThan(60_000);
    const result = runReplay(meadow, run.replay);
    expect(result.finished).toBe(true);
    expect(result.lapTimes).toEqual(run.lapTimes);
  });

  it('stays small enough to send even if steering changes every frame', () => {
    const rec = new ReplayRecorder('meadow-loop', 'test');
    for (let i = 0; i < 60 * 120; i++) rec.record({ throttle: 1, brake: 0, steer: Math.sin(i * 0.7), drift: i % 90 < 40 });
    expect(JSON.stringify(rec.finish()).length).toBeLessThan(MAX_REPLAY_BYTES);
  });
});

describe('server-side replay verification', () => {
  it('accepts a genuine time trial on every track, quickly', () => {
    for (const def of TRACKS) {
      const r = def === meadow ? run : recordTimeTrial(def);
      const t0 = performance.now();
      const verdict = verifyReplay(def.id, r.lapTimes, JSON.parse(JSON.stringify(r.replay)));
      const ms = performance.now() - t0;
      expect(verdict).toEqual({ ok: true, lapTimes: r.lapTimes, totalMs: r.lapTimes.reduce((a, b) => a + b, 0) });
      // a serverless function can afford this per submission
      expect(ms).toBeLessThan(1500);
    }
  });

  it('accepts a genuine race against the bots at every difficulty (bots re-run too), quickly', () => {
    for (const level of ['easy', 'medium', 'hard', 'expert'] as const) {
      const r = recordTimeTrial(meadow, meadow.laps, 1, level);
      const t0 = performance.now();
      const verdict = verifyReplay(meadow.id, r.lapTimes, JSON.parse(JSON.stringify(r.replay)), { rivals: level });
      expect(verdict).toMatchObject({ ok: true, lapTimes: r.lapTimes });
      expect(performance.now() - t0).toBeLessThan(3000);
    }
  });

  it('rejects a time that the inputs do not produce', () => {
    const faster = [run.lapTimes[0]! - 500, ...run.lapTimes.slice(1)];
    expect(verifyReplay(meadow.id, faster, run.replay)).toMatchObject({ ok: false, error: expect.stringMatching(/reproduce/) });
  });

  it('rejects inputs that stop before the finish line', () => {
    const half = { ...run.replay, runs: run.replay.runs.slice(0, Math.floor(run.replay.runs.length / 6) * 3) };
    expect(verifyReplay(meadow.id, run.lapTimes, half)).toMatchObject({ ok: false, error: expect.stringMatching(/finish/) });
  });

  it('rejects another track, an old version and malformed runs', () => {
    expect(verifyReplay(meadow.id, run.lapTimes, { ...run.replay, track: 'dune-canyon' }).ok).toBe(false);
    expect(verifyReplay(meadow.id, run.lapTimes, { ...run.replay, v: 1 })).toMatchObject({ ok: false, error: expect.stringMatching(/reload/) });
    for (const runs of [[1, 9, 0], [1, 1, 51], [0, 1, 0], [1.5, 1, 0], [1, 1]]) {
      expect(verifyReplay(meadow.id, run.lapTimes, { ...run.replay, runs }).ok).toBe(false);
    }
    expect(verifyReplay(meadow.id, run.lapTimes, null).ok).toBe(false);
  });

  it('refuses a replay longer than any race without simulating it', () => {
    const t0 = performance.now();
    const v = verifyReplay(meadow.id, run.lapTimes, { ...run.replay, runs: [1e9, 1, 0] });
    expect(v).toMatchObject({ ok: false, error: expect.stringMatching(/longer/) });
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('stops simulating a second after the claimed finish', () => {
    // a real replay with a 20-minute idle tail, claiming laps 2 s faster than it drove
    const padded = { ...run.replay, runs: [...run.replay.runs, 60 * 60 * 20, 0, 0] };
    const t0 = performance.now();
    const claimed = run.lapTimes.map((t) => t - 2000);
    expect(verifyReplay(meadow.id, claimed, padded)).toMatchObject({ ok: false, error: expect.stringMatching(/reproduce/) });
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
