import { describe, expect, it } from 'vitest';
import { PADDOCK } from '../src/track/paddock';
import { layoutPoints, TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';
import { placePads } from '../src/track/pads';
import { RaceSim, type RacerSpec } from '../src/sim/raceSim';
import { rivalSpecs } from '../src/sim/rivals';
import { TRACKS } from '../src/track/tracks';
import { TRACK_RULES } from '../src/shared/trackRules';

describe('Paddock (practice map)', () => {
  const path = new TrackPath(PADDOCK);

  it('is a small closed loop, about 300 m', () => {
    const { gap, headingError } = layoutPoints(PADDOCK.layout!);
    expect(gap).toBeLessThan(1);
    expect(headingError).toBeLessThan(0.01);
    expect(path.length).toBeGreaterThan(280);
    expect(path.length).toBeLessThan(340);
  });

  it('never bends tighter than the barrier offset', () => {
    const minRadius = Math.min(...path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature))));
    expect(minRadius).toBeGreaterThan(PADDOCK.width / 2 + PADDOCK.verge);
  });

  it('is not a race track: no boards, no ruleset', () => {
    expect(TRACKS.some((t) => t.id === PADDOCK.id)).toBe(false);
    expect(TRACK_RULES[PADDOCK.id]).toBeUndefined();
  });

  it('a kart laps it inside the barriers, with boost boxes to grab', () => {
    const ai = rivalSpecs('hard', [0])[0]!;
    const spec: RacerSpec = { ...ai, name: 'Bot' };
    const sim = new RaceSim(path, computeWalls(path), placePads(path), [spec], { laps: 3, checkpoints: 16, countdown: 0.01 });
    expect(sim.boxes.length).toBeGreaterThan(0);
    const r = sim.racers[0]!;
    let maxLateral = 0;
    for (let i = 0; i < 60 * 120 && r.finishTime === null; i++) {
      sim.step(1 / 60, null);
      maxLateral = Math.max(maxLateral, Math.abs(r.proj.lateral));
    }
    expect(r.finishTime).not.toBeNull();
    expect(maxLateral).toBeLessThan(PADDOCK.width / 2 + PADDOCK.verge);
    // short laps: a lap every 6 to 40 s
    expect(r.finishTime! / 3).toBeGreaterThan(6);
    expect(r.finishTime! / 3).toBeLessThan(40);
  });
});
