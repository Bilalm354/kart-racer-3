import { describe, expect, it } from 'vitest';
import { type AutopilotOptions } from '../src/sim/autopilot';
import { createKartState } from '../src/sim/kartPhysics';
import { RaceSim, KART_CONTACT } from '../src/sim/raceSim';
import { rivalSpecs, type Difficulty } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const NOVICE: AutopilotOptions = { drift: false, pace: 0.82, cornerCut: 0.4 };
const EXPERT: AutopilotOptions = { drift: true, pace: 0.99 };

describe.each(TRACKS)('race against rivals on $name', (def) => {
  const path = new TrackPath(def);
  const walls = computeWalls(path);
  const pads = placePads(path);

  function race(difficulty: Difficulty, player: AutopilotOptions, rocket = false) {
    const sim = new RaceSim(path, walls, pads, [
      { name: 'You', color: 0, ai: null },
      ...rivalSpecs(difficulty, [1, 2, 3]),
    ], { laps: def.laps, checkpoints: 16, countdown: 3, rubberBand: difficulty === 'easy', easy: difficulty === 'easy' });
    const you = sim.racers[0]!;
    let maxLateral = 0;
    for (let i = 0; i < 60 * 300 && sim.racers.some((r) => r.finishTime === null); i++) {
      if (rocket && sim.sinceGo >= -0.05) sim.pressStart(you);
      // the scripted player goes for boost boxes and fires them like a good rival would
      sim.step(1 / 60, sim.driveLike(you, { ...player, itemSkill: player.drift ? 1 : 0 }));
      for (const r of sim.racers) maxLateral = Math.max(maxLateral, Math.abs(r.proj.lateral));
    }
    return { sim, you, maxLateral };
  }

  it('everyone finishes, inside the barriers, in a clear order', () => {
    const { sim, maxLateral } = race('medium', EXPERT);
    expect(sim.racers.every((r) => r.finishTime !== null)).toBe(true);
    expect(new Set(sim.racers.map((r) => r.place)).size).toBe(4);
    expect(maxLateral).toBeLessThan(def.width / 2 + def.verge);
    const times = sim.standings().map((r) => r.finishTime!);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('is deterministic: the same race twice gives the same result', () => {
    const a = race('hard', EXPERT).sim.racers.map((r) => r.finishTime);
    const b = race('hard', EXPERT).sim.racers.map((r) => r.finishTime);
    expect(a).toEqual(b);
  });

  it('Easy is beatable by a cautious driver who never drifts', () => {
    expect(race('easy', NOVICE).you.place).toBe(1);
  });

  it('Hard beats a driver who never drifts', () => {
    expect(race('hard', { drift: false, pace: 0.97 }).you.place).toBeGreaterThan(1);
  });

  it('Hard is close for an expert: clean drifts and a rocket start', () => {
    const { sim, you } = race('hard', EXPERT, true);
    const winner = sim.standings()[0]!;
    expect(you.finishTime!).toBeLessThan(winner.finishTime! * 1.02);
  });

  it('the rivals drift through corners', () => {
    const sim = new RaceSim(path, walls, pads, rivalSpecs('medium', [1, 2, 3]), { laps: 1, checkpoints: 16, countdown: 0.1 });
    const drifts = new Set<number>();
    for (let i = 0; i < 60 * 60; i++) {
      for (const e of sim.step(1 / 60, null)) if (e.kind === 'kart' && e.e.type === 'drift-start') drifts.add(e.racer);
    }
    expect(drifts.size).toBe(3);
  });
});

describe('kart-to-kart contact', () => {
  it('pushes overlapping karts apart and trades their closing speed', () => {
    const path = new TrackPath(TRACKS[0]!);
    const sim = new RaceSim(path, [], [], rivalSpecs('easy', [1, 2]).slice(0, 2), { laps: 1, checkpoints: 4, countdown: 0 });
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
