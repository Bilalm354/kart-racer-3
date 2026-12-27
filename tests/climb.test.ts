import { describe, expect, it } from 'vitest';
import { CLIMB, climbTrack, ClimbRun, levelName } from '../src/sim/climb';
import { RaceSim } from '../src/sim/raceSim';
import { cpuRace, DIFFICULTIES, rivalSpecs, rivalSpecsAt } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';
import { ladder } from '../src/ui/climbView';
import { labClimb } from './labDrivers';

const YOU = { name: 'You', color: 0, ai: null };

/** Ends the run's current race with you in this place; everyone ahead is home, a second apart. */
function race(run: ClimbRun, place: number) {
  const path = new TrackPath(run.track);
  const { specs, opts } = run.setup(YOU);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), specs, opts);
  const order = sim.racers.slice(1);
  order.splice(place - 1, 0, sim.racers[0]!);
  order.forEach((r, i) => {
    r.place = i + 1;
    if (i < place) r.finishTime = 60 + i;
  });
  return run.finish(sim);
}

describe('Climb', () => {
  it('goes Easy, Medium, Hard, Expert, then harder every race', () => {
    expect([1, 2, 3, 4, 5, 7].map(levelName)).toEqual(['Easy', 'Medium', 'Hard', 'Expert', 'Expert +1', 'Expert +3']);
    const run = new ClimbRun('a');
    const speeds: number[] = [];
    for (let i = 0; i < 7; i++) {
      const { specs, opts } = run.setup(YOU);
      expect(specs).toHaveLength(8);
      expect(new Set(specs.map((s) => s.gridSlot)).size).toBe(8);
      expect(opts.laps).toBe(3);
      // up to Expert it is Quick race's own grid and rules
      if (i < 4) expect({ specs, easy: opts.easy }).toEqual({ specs: cpuRace(YOU, DIFFICULTIES[i]!).specs, easy: i === 0 });
      else expect(specs[0]!.gridSlot).toBe(0);
      speeds.push(Math.max(...specs.map((s) => s.ai?.speed ?? 0)));
      race(run, 1);
    }
    // below Expert the levels differ in pace and drifting too, not just top speed
    for (let i = 4; i < speeds.length; i++) expect(speeds[i]!).toBeGreaterThan(speeds[i - 1]!);
  });

  it('puts the top 3 through to a new track', () => {
    const run = new ClimbRun('a');
    const first = run.track.id;
    expect(race(run, 3)).toMatchObject({ race: 1, place: 3, through: true, missedBy: 0 });
    expect(run).toMatchObject({ race: 2, cleared: 1, won: 0, retries: 1, over: false });
    expect(run.track.id).not.toBe(first);
    race(run, 1);
    expect(run).toMatchObject({ race: 3, won: 1, places: [3, 1] });
  });

  it('forgives one miss a run: the same race again, then it is over', () => {
    const run = new ClimbRun('a');
    race(run, 1);
    const track = run.track;
    expect(race(run, 5)).toMatchObject({ race: 2, place: 5, through: false, missedBy: 2 });
    expect(run).toMatchObject({ race: 2, retries: 0, over: false });
    expect(run.track).toBe(track);
    // through on the retry, but it isn't given back
    race(run, 2);
    expect(run).toMatchObject({ race: 3, retries: 0, over: false });
    race(run, 4);
    expect(run).toMatchObject({ race: 3, cleared: 2, over: true });
  });

  it('makes a different track per seed, the same one for the same seed', () => {
    expect(climbTrack('x').layout).toEqual(climbTrack('x').layout);
    expect(climbTrack('x').layout).not.toEqual(climbTrack('y').layout);
  });

  it('shows six races of the ladder, the next one always among them', () => {
    expect(ladder(2)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ladder(9)).toEqual([6, 7, 8, 9, 10, 11]);
  });

  it('the rival ladder meets the fixed levels and keeps climbing', () => {
    DIFFICULTIES.forEach((d, level) => {
      rivalSpecsAt(level, CLIMB.extraSpeed).forEach((s, j) => {
        const want = rivalSpecs(d)[j]!.ai!;
        expect(s.ai!.speed).toBeCloseTo(want.speed, 9);
        expect(s.ai!.pace).toBeCloseTo(want.pace!, 9);
      });
    });
  });

  it('a beginner clears Easy, a quick player gets to Expert or past it, and nobody runs for ever', () => {
    const median = (kind: 'novice' | 'owner') => [1, 2, 3].map((n) => labClimb(kind, n).cleared).sort((a, b) => a - b)[1]!;
    expect(median('novice')).toBeGreaterThanOrEqual(1);
    const owner = median('owner');
    expect(owner).toBeGreaterThanOrEqual(3);
    expect(owner).toBeLessThan(12);
  }, 60_000);
});
