import { describe, expect, it } from 'vitest';
import { RaceFinish } from '../src/sim/raceFinish';
import { RACE_CHECKPOINTS, RaceSim, type RacerSpec } from '../src/sim/raceSim';
import { quantizeInput, RACE_COUNTDOWN_S, ReplayRecorder } from '../src/sim/replay';
import { rivalSpecs, type Difficulty } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const meadow = TRACKS.find((t) => t.id === 'meadow-loop')!;

/** A race against the CPU as game.ts plays it: the player records a replay, then everyone is watched home. */
function playRace(level: Difficulty, laps: number) {
  const path = new TrackPath(meadow);
  const specs: RacerSpec[] = [{ name: 'me', color: 0, ai: null }, ...rivalSpecs(level, [1, 2, 3])];
  const sim = new RaceSim(path, computeWalls(path), placePads(path), specs, {
    laps,
    checkpoints: RACE_CHECKPOINTS,
    countdown: RACE_COUNTDOWN_S,
    rubberBand: level === 'easy',
    easy: level === 'easy',
  });
  const you = sim.racers[0]!;
  const rec = new ReplayRecorder(meadow.id, 'test');
  // a good driver who uses boxes, so the CPU is still racing at the finish
  for (let i = 0; i < 60 * 300 && you.finishTime === null; i++) {
    const input = quantizeInput(sim.driveLike(you, { itemSkill: 1 }));
    sim.step(1 / 60, input);
    rec.record(you.givenInput);
  }
  const atFinish = sim.racers.map((r) => r.finishTime);
  for (let i = 0; i < 60 * 300 && sim.racers.some((r) => r.finishTime === null); i++) sim.step(1 / 60, null);
  const totals = sim.racers.map((r) => r.race.lapTimes.reduce((a, b) => a + b, 0));
  return { replay: rec.finish(), atFinish, totals, path };
}

describe('RaceFinish: CPU times the moment you cross the line', () => {
  it('gives every kart exactly the time the watched race ends with', () => {
    for (const level of ['easy', 'hard'] as const) {
      const race = playRace(level, 3);
      // some CPU karts were still out there when the player finished
      expect(race.atFinish.some((t) => t === null)).toBe(true);
      const finish = new RaceFinish(race.path, computeWalls(race.path), placePads(race.path), race.replay, { laps: 3, difficulty: level });
      const t0 = performance.now();
      let slices = 0;
      while (!finish.advance(600)) slices++;
      const ms = performance.now() - t0;
      expect(finish.totals()).toEqual(race.totals);
      // cheap enough to spread over a few frames on a phone
      expect(slices).toBeLessThan(60);
      expect(ms).toBeLessThan(3000);
    }
  });
});
