import { describe, expect, it } from 'vitest';
import { createKartState } from '../src/sim/kartPhysics';
import { RaceSim, KART_CONTACT } from '../src/sim/raceSim';
import { DIFFICULTIES, rivalSpecs } from '../src/sim/rivals';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { labRace } from './labDrivers';

/** Whole races at every level. Who wins them: tests/raceLevels.test.ts. */
describe.each(TRACKS)('race against rivals on $name', (def) => {
  const path = new TrackPath(def);

  it.each(DIFFICULTIES)('%s: all 8 finish, inside the barriers, in a clear order, nobody stuck', (level) => {
    let maxLateral = 0;
    let stuck = 0;
    const { sim } = labRace(def, level, 'expert', 1, {
      path,
      onStep: (s, ev) => {
        for (const r of s.racers) maxLateral = Math.max(maxLateral, Math.abs(r.proj.lateral));
        stuck += ev.filter((e) => e.kind === 'unstick').length;
      },
    });
    expect(sim.racers).toHaveLength(8);
    expect(sim.racers.every((r) => r.finishTime !== null)).toBe(true);
    expect(new Set(sim.racers.map((r) => r.place)).size).toBe(8);
    expect(maxLateral).toBeLessThan(def.width / 2 + def.verge);
    expect(stuck).toBe(0);
    const times = sim.standings().map((r) => r.finishTime!);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('is deterministic: the same race twice gives the same result', () => {
    const run = () => labRace(def, 'expert', 'owner', 1, { path }).sim.racers.map((r) => r.finishTime);
    expect(run()).toEqual(run());
  });

  it('no pile-up at the first corners: everyone is up to speed and going the right way after 12 s', () => {
    for (const level of DIFFICULTIES) {
      let min = Infinity;
      labRace(def, level, 'expert', 2, {
        path,
        laps: 1,
        onStep: (s) => {
          if (Math.abs(s.sinceGo - 12) > 0.01) return;
          for (const r of s.racers) min = Math.min(min, s.progress(r));
        },
      });
      // the last kart has covered a good stretch (it averaged over 13 m/s from a standing start)
      expect(min).toBeGreaterThan(160);
    }
  });
});

describe('kart-to-kart contact', () => {
  it('pushes overlapping karts apart and trades their closing speed', () => {
    const path = new TrackPath(TRACKS[0]!);
    const sim = new RaceSim(path, [], [], rivalSpecs('easy').slice(0, 2), { laps: 1, checkpoints: 4, countdown: 0 });
    const [a, b] = sim.racers;
    Object.assign(a!.kart, createKartState(0, 0, 0), { vx: 5 });
    Object.assign(b!.kart, createKartState(1, 0, 0), { vx: -5 });
    a!.world.teleport(0, 0, 0);
    b!.world.teleport(1, 0, 0);
    const events = sim.step(1 / 60, null);
    expect(Math.hypot(b!.kart.x - a!.kart.x, b!.kart.z - a!.kart.z)).toBeGreaterThanOrEqual(KART_CONTACT - 1e-6);
    expect(a!.kart.vx).toBeLessThan(0);
    expect(b!.kart.vx).toBeGreaterThan(0);
    expect(events.some((e) => e.kind === 'bump' && e.withKart)).toBe(true);
  });
});
