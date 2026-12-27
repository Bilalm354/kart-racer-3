import { describe, expect, it } from 'vitest';
import { KNOCKOUT, knockoutTrack, KnockoutRun, reached } from '../src/sim/knockout';
import { RaceSim, type Racer } from '../src/sim/raceSim';
import { DIFFICULTIES, rivalSpecs, rivalSpecsAt } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';
import { labKnockout } from './labDrivers';

const DT = 1 / 60;
const YOU = { name: 'You', color: 0, ai: null };

/** This lap's sim, and a way to end it with everyone home in the given order (names, first to last; the last one never gets there). */
function lapOf(run: KnockoutRun) {
  const path = new TrackPath(run.track);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), run.specs(YOU), KnockoutRun.simOptions);
  const end = (order: string[]) => {
    order.forEach((name, i) => {
      const r = sim.racers.find((x) => x.spec.name === name)! as Racer;
      if (i < order.length - 1) r.finishTime = 20 + i;
      r.place = i + 1;
    });
    return run.settle(sim, DT);
  };
  return { sim, end };
}
const poleFirst = (run: KnockoutRun) => [...run.specs(YOU)].sort((a, b) => b.gridSlot! - a.gridSlot!).map((s) => s.name);

describe('Knockout', () => {
  it('puts last place out and lines the rest up in reverse', () => {
    const run = new KnockoutRun('a');
    const { sim, end } = lapOf(run);
    expect(sim.racers).toHaveLength(8);
    expect(run.settle(sim, DT)).toBeNull();
    const order = ['You', 'Rosa', 'Tank', 'Juno', 'Moss', 'Bolt', 'Fizz', 'Pip'];
    expect(end(order)).toMatchObject({ out: 'Pip', youOut: false, place: 1, roundWon: false });
    expect(run).toMatchObject({ round: 1, lap: 2, survived: 1, won: 1, over: false });
    expect(poleFirst(run)).toEqual(['Fizz', 'Bolt', 'Moss', 'Juno', 'Tank', 'Rosa', 'You']);
    // and the sim puts them there: pole is furthest up the road
    const next = lapOf(run).sim;
    const road = [...next.racers].sort((a, b) => next.progress(b) - next.progress(a)).map((r) => r.spec.name);
    expect(road).toEqual(poleFirst(run));
  });

  it('ends the run when you are last', () => {
    const run = new KnockoutRun('a');
    const lap = lapOf(run).end(['Rosa', 'Tank', 'Juno', 'Moss', 'Bolt', 'Fizz', 'Pip', 'You']);
    expect(lap).toMatchObject({ youOut: true, out: 'You', by: { name: 'Pip' } });
    expect(run).toMatchObject({ over: true, survived: 0 });
  });

  it('gives the last kart left a new round: new track, eight quicker karts, you at the back', () => {
    const run = new KnockoutRun('a');
    const track = run.track.id;
    const speed = () => Math.max(...run.specs(YOU).map((s) => s.ai?.speed ?? 0));
    const before = speed();
    let lap = null;
    for (let i = 0; i < KNOCKOUT.laps; i++) {
      const names = run.specs(YOU).map((s) => s.name);
      lap = lapOf(run).end(names); // you first
    }
    expect(lap).toMatchObject({ roundWon: true });
    expect(run).toMatchObject({ round: 2, lap: 1, survived: 7 });
    expect(run.track.id).not.toBe(track);
    expect(run.specs(YOU)).toHaveLength(8);
    expect(poleFirst(run).at(-1)).toBe('You');
    expect(speed()).toBeGreaterThan(before);
  });

  it('never waits long for stragglers once you are home', () => {
    const run = new KnockoutRun('a');
    const { sim } = lapOf(run);
    sim.racers[0]!.finishTime = 20;
    sim.racers[0]!.place = 1;
    sim.racers.slice(1).forEach((r, i) => (r.place = i + 2));
    let steps = 0;
    while (!run.settle(sim, DT)) steps++;
    expect(steps * DT).toBeLessThan(KNOCKOUT.wait + 0.1);
  });

  it('makes a different track per seed, the same one for the same seed', () => {
    expect(knockoutTrack('x').layout).toEqual(knockoutTrack('x').layout);
    expect(knockoutTrack('x').layout).not.toEqual(knockoutTrack('y').layout);
  });

  it('reads laps survived as round and lap', () => {
    expect(reached(0)).toEqual({ round: 1, lap: 1 });
    expect(reached(17)).toEqual({ round: 3, lap: 4 });
  });

  it('the rival ladder meets the fixed levels and keeps climbing', () => {
    DIFFICULTIES.forEach((d, level) => {
      rivalSpecsAt(level, 0.03).forEach((s, j) => {
        const want = rivalSpecs(d)[j]!.ai!;
        expect(s.ai!.speed).toBeCloseTo(want.speed, 9);
        expect(s.ai!.pace).toBeCloseTo(want.pace!, 9);
      });
    });
    expect(rivalSpecsAt(5, 0.03)[0]!.ai!.speed).toBeGreaterThan(rivalSpecsAt(4, 0.03)[0]!.ai!.speed);
  });

  it('a quick player gets well past a careful one, and nobody runs for ever', () => {
    const median = (kind: 'novice' | 'owner') => [1, 2, 3].map((n) => labKnockout(kind, n).survived).sort((a, b) => a - b)[1]!;
    const novice = median('novice');
    const owner = median('owner');
    expect(novice).toBeGreaterThanOrEqual(2);
    expect(owner).toBeGreaterThan(novice + 7);
    expect(owner).toBeLessThan(50);
  }, 60_000);
});
