import { describe, expect, it } from 'vitest';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { autopilot } from '../src/sim/autopilot';
import { createKartState, stepKart } from '../src/sim/kartPhysics';
import { Race } from '../src/sim/race';

describe.each(TRACKS)('track $name', (def) => {
  const path = new TrackPath(def);

  it('has a sensible length', () => {
    expect(path.length).toBeGreaterThan(600);
    expect(path.length).toBeLessThan(2000);
  });

  it('never bends tighter than the barrier offset', () => {
    const minRadius = Math.min(...path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature))));
    expect(minRadius).toBeGreaterThan(def.width / 2 + def.verge);
  });

  it('projects points back onto the line', () => {
    for (const s of [0, 100, 333, path.length - 1]) {
      const f = path.frameAt(s);
      const p = path.project(f.x + f.rx * 3, f.z + f.rz * 3);
      expect(Math.abs(p.lateral - 3)).toBeLessThan(0.3);
      const ds = Math.abs(p.s - path.wrap(s));
      expect(Math.min(ds, path.length - ds)).toBeLessThan(1);
    }
  });

  function simulateRace(drift: boolean) {
    const dt = 1 / 60;
    const startS = def.startAt * path.length;
    const spawnS = path.wrap(startS - 8);
    const f = path.frameAt(spawnS);
    const kart = createKartState(f.x, f.z, path.yawAt(spawnS));
    const race = new Race({ laps: def.laps, trackLength: path.length, startS, checkpointCount: 12, countdownSeconds: 0.01 });
    let proj = path.project(kart.x, kart.z);
    let maxLateral = 0;
    let boosts = 0;
    for (let i = 0; i < 60 * 240 && race.phase !== 'finished'; i++) {
      const surface = Math.abs(proj.lateral) <= def.width / 2 ? 'road' : 'grass';
      const events = stepKart(kart, autopilot(kart, path, proj.s, { drift }), { surface, onBoostPad: false }, dt);
      boosts += events.filter((e) => e.type === 'boost').length;
      kart.x += kart.vx * dt;
      kart.z += kart.vz * dt;
      kart.vy = 0;
      const next = path.project(kart.x, kart.z, proj.index);
      race.update(dt, proj.s, next.s);
      proj = next;
      maxLateral = Math.max(maxLateral, Math.abs(proj.lateral));
    }
    const total = race.lapTimes.reduce((a, b) => a + b, 0);
    return { race, maxLateral, boosts, total };
  }

  it('the autopilot can finish a full race inside the barriers', () => {
    const { race, maxLateral, total } = simulateRace(false);
    expect(race.phase).toBe('finished');
    expect(maxLateral).toBeLessThan(def.width / 2 + def.verge);
    const avgLap = total / race.lapTimes.length / 1000;
    expect(avgLap).toBeGreaterThan(20);
    expect(avgLap).toBeLessThan(70);
  });

  it('drifting well is faster than never drifting (skill pays off)', () => {
    const grip = simulateRace(false);
    const drift = simulateRace(true);
    expect(drift.race.phase).toBe('finished');
    expect(drift.boosts).toBeGreaterThan(5);
    expect(drift.total).toBeLessThan(grip.total * 0.98);
    expect(drift.maxLateral).toBeLessThan(def.width / 2 + def.verge);
  });
});
