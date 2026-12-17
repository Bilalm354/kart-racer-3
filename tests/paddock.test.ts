import { describe, expect, it } from 'vitest';
import { PADDOCK, PADDOCK_SPOTS, paddockSurface, RING, ringDistance } from '../src/track/paddock';
import { layoutPoints, TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';
import { placePads } from '../src/track/pads';
import { RaceSim, type RacerSpec } from '../src/sim/raceSim';
import { rivalSpecs } from '../src/sim/rivals';
import { TRACKS } from '../src/track/tracks';
import { TRACK_RULES } from '../src/shared/trackRules';
import { PaddockGames } from '../src/paddock/games';

const path = new TrackPath(PADDOCK);
const you: RacerSpec = { name: 'You', color: 0, ai: null };

function soloSim() {
  return new RaceSim(path, computeWalls(path), placePads(path), [you], {
    laps: 999, checkpoints: 16, countdown: 0.01, surfaceAt: (x, z) => paddockSurface(x, z, false),
  });
}

/** Put the player at (x, z) facing `yaw`, standing still. */
function placeAt(sim: RaceSim, x: number, z: number, yaw: number) {
  const r = sim.racers[0]!;
  Object.assign(r.kart, { x, z, yaw, vx: 0, vz: 0 });
  r.world.teleport(x, 0, z);
  return r;
}

describe('Paddock (practice playground)', () => {
  it('is a big closed ring road, about 250 x 180 m with its barrier', () => {
    const { gap, headingError } = layoutPoints(PADDOCK.layout!);
    expect(gap).toBeLessThan(1);
    expect(headingError).toBeLessThan(0.01);
    const xs = path.samples.map((p) => p.x);
    const zs = path.samples.map((p) => p.z);
    const outer = PADDOCK.width + PADDOCK.verge * 2;
    expect(Math.max(...xs) - Math.min(...xs) + outer).toBeGreaterThan(240);
    expect(Math.max(...zs) - Math.min(...zs) + outer).toBeGreaterThan(170);
    // the ring's rectangle matches the layout
    expect(Math.abs(Math.min(...xs) - (RING.x - RING.hx))).toBeLessThan(0.5);
    expect(Math.abs(Math.max(...zs) - (RING.z + RING.hz))).toBeLessThan(0.5);
  });

  it('never bends tighter than the barrier offset', () => {
    const minRadius = Math.min(...path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature))));
    expect(minRadius).toBeGreaterThan(PADDOCK.width / 2 + PADDOCK.verge);
  });

  it('is not a race track: no boards, no ruleset', () => {
    expect(TRACKS.some((t) => t.id === PADDOCK.id)).toBe(false);
    expect(TRACK_RULES[PADDOCK.id]).toBeUndefined();
  });

  it('has a barrier only on the outside, plus the planters and the closed loop', () => {
    for (const w of computeWalls(path)) {
      const p = path.project(w.x, w.z);
      const planter = PADDOCK_SPOTS.planters.some((q) => Math.hypot(q.x - w.x, q.z - w.z) < q.r + 1);
      const loop = Math.hypot(w.x - PADDOCK_SPOTS.loop.x, w.z - PADDOCK_SPOTS.loop.z) < 12;
      if (!planter && !loop) expect(p.lateral).toBeGreaterThan(PADDOCK.width / 2);
    }
  });

  it('is paved inside the ring, the pond is slow unless you fly over it, the verge is grass', () => {
    expect(paddockSurface(RING.x, RING.z + 30, false)).toBe('road');
    expect(paddockSurface(PADDOCK_SPOTS.pond.x, PADDOCK_SPOTS.pond.z, false)).toBe('grass');
    expect(paddockSurface(PADDOCK_SPOTS.pond.x, PADDOCK_SPOTS.pond.z, true)).toBe('road');
    expect(ringDistance(-PADDOCK.width / 2 - 3, RING.z)).toBeGreaterThan(PADDOCK.width / 2);
    expect(paddockSurface(-PADDOCK.width / 2 - 3, RING.z, false)).toBe('grass');
  });

  it('a kart laps the ring road inside the barrier, with boost boxes to grab', () => {
    const ai = rivalSpecs('hard', [0])[0]!;
    const spec: RacerSpec = { ...ai, name: 'Bot' };
    const sim = new RaceSim(path, computeWalls(path), placePads(path), [spec], { laps: 2, checkpoints: 16, countdown: 0.01 });
    expect(sim.boxes.length).toBeGreaterThan(0);
    const r = sim.racers[0]!;
    let maxLateral = 0;
    for (let i = 0; i < 60 * 120 && r.finishTime === null; i++) {
      sim.step(1 / 60, null);
      maxLateral = Math.max(maxLateral, r.proj.lateral);
    }
    expect(r.finishTime).not.toBeNull();
    expect(maxLateral).toBeLessThan(PADDOCK.width / 2 + PADDOCK.verge);
  });

  it('you can drive off the ring road into the plaza at full speed', () => {
    const sim = soloSim();
    // from the west straight, turn right into the middle (heading +X)
    const r = placeAt(sim, 0, 70, Math.PI / 2);
    let minSpeed = Infinity;
    for (let i = 0; i < 60 * 3; i++) {
      sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, drift: false });
      if (i > 90) minSpeed = Math.min(minSpeed, Math.hypot(r.kart.vx, r.kart.vz));
    }
    expect(r.kart.x).toBeGreaterThan(60);
    expect(minSpeed).toBeGreaterThan(20);
  });

  it('a held drift on the donut pad spins a donut', () => {
    const sim = soloSim();
    const d = PADDOCK_SPOTS.donut;
    // a full-lock drift circles ~15 m: start where that circle sits on the pad
    const r = placeAt(sim, d.x - 18, d.z + 16, Math.PI / 2);
    const games = new PaddockGames();
    let donuts = 0;
    for (let i = 0; i < 60 * 12; i++) {
      // build speed, then hold drift and full lock
      const drift = i > 60;
      sim.step(1 / 60, { throttle: 1, brake: 0, steer: drift ? -1 : 0, drift });
      const k = r.kart;
      const ev = games.step(1 / 60, { x: k.x, z: k.z, yaw: k.yaw, vx: k.vx, vz: k.vz, speed: Math.hypot(k.vx, k.vz), drifting: k.driftDir !== 0, driftLevel: k.driftLevel }, false);
      donuts += ev.filter((e) => e.type === 'callout' && e.text.startsWith('DONUT')).length;
    }
    expect(donuts).toBeGreaterThanOrEqual(2);
  });
});
