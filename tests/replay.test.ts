import { describe, expect, it } from 'vitest';
import { RaceSim } from '../src/sim/raceSim';
import { quantizeInput, ReplayRecorder, runReplay } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { MAX_REPLAY_BYTES } from '../src/shared/scoreRules';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

describe('input replays', () => {
  it('re-simulating a recorded time trial reproduces its lap times exactly', () => {
    const def = TRACKS[0]!;
    const path = new TrackPath(def);
    const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'me', color: 0, ai: null }], { laps: def.laps, checkpoints: 16, countdown: 3 });
    const you = sim.racers[0]!;
    const rec = new ReplayRecorder(def.id, 'test');
    for (let i = 0; i < 60 * 200 && you.finishTime === null; i++) {
      if (sim.sinceGo >= -0.05 && sim.sinceGo < 0) {
        sim.pressStart(you);
        rec.pressStart();
      }
      // a driver who grabs boxes and fires the boosts, so items go through the replay too
      const input = sim.sinceGo < 0 ? null : quantizeInput(sim.driveLike(you, { itemSkill: 1 }));
      rec.record(input);
      sim.step(1 / 60, input ?? { throttle: 0, brake: 0, steer: 0, drift: false });
    }
    expect(you.finishTime).not.toBeNull();
    expect(rec.finish().runs.some((_, i, runs) => i % 3 === 1 && (runs[i]! & 8) !== 0)).toBe(true);
    const replay = rec.finish();
    // compact enough to send with a score
    expect(JSON.stringify(replay).length).toBeLessThan(60_000);
    const result = runReplay(def, replay);
    expect(result.finished).toBe(true);
    expect(result.lapTimes).toEqual(you.race.lapTimes);
  });

  it('stays small enough to send even if steering changes every frame', () => {
    const rec = new ReplayRecorder('meadow-loop', 'test');
    for (let i = 0; i < 60 * 120; i++) rec.record({ throttle: 1, brake: 0, steer: Math.sin(i * 0.7), drift: i % 90 < 40 });
    expect(JSON.stringify(rec.finish()).length).toBeLessThan(MAX_REPLAY_BYTES);
  });
});
