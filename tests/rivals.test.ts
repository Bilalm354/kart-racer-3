import { describe, expect, it } from 'vitest';
import { curvatureAhead } from '../src/sim/autopilot';
import { createKartState, forwardSpeed } from '../src/sim/kartPhysics';
import { RACE_CHECKPOINTS, RaceSim, type RacerSpec, type SimEvent } from '../src/sim/raceSim';
import { cpuRace, DIFFICULTIES, habitOf, rivalSpecs, type Difficulty, type Habit } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const def = TRACKS[0]!;
const path = new TrackPath(def);
const YOU: RacerSpec = { name: 'You', color: 0, ai: null };
const rival = (level: Difficulty, habit: Habit) => rivalSpecs(level).find((r) => habitOf(r.name) === habit)!;
const simOf = (specs: RacerSpec[], extra = {}) =>
  new RaceSim(path, computeWalls(path), placePads(path), specs, { laps: 3, checkpoints: RACE_CHECKPOINTS, countdown: 0.5, ...extra });

/** Each rival alone on the track for a whole race. */
function solo(spec: RacerSpec, watch: (sim: RaceSim, events: SimEvent[]) => void) {
  const sim = simOf([spec]);
  for (let i = 0; i < 60 * 300 && sim.racers[0]!.finishTime === null; i++) watch(sim, sim.step(1 / 60, null));
  return sim;
}

/** You and one rival side by side (or nose to tail) at speed on a straight; you hold your line. */
function faceOff(spec: RacerSpec, you: { s: number; lateral: number }, them: { s: number; lateral: number }, seconds: number) {
  const sim = simOf([YOU, spec], { countdown: 0.01 });
  sim.step(1 / 60, null);
  const start = def.startAt * path.length + 5;
  sim.racers.forEach((r, i) => {
    const at = i ? them : you;
    const s = path.wrap(start + at.s);
    const f = path.frameAt(s);
    const yaw = path.yawAt(s);
    Object.assign(r.kart, createKartState(f.x + f.rx * at.lateral, f.z + f.rz * at.lateral, yaw), { vx: Math.sin(yaw) * 28, vz: Math.cos(yaw) * 28, pedal: 1 });
    r.world.teleport(r.kart.x, 0, r.kart.z);
    r.proj = path.project(r.kart.x, r.kart.z);
    r.speedScale = 0.75;
    r.spec = r.spec.ai ? { ...r.spec, ai: { ...r.spec.ai, speed: 0.75 } } : r.spec;
  });
  let touched = false;
  for (let i = 0; i < seconds * 60; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, drift: false });
    const [a, b] = sim.racers;
    if (Math.hypot(a!.kart.x - b!.kart.x, a!.kart.z - b!.kart.z) < 2.2) touched = true;
  }
  return { sim, touched, across: Math.abs(sim.racers[1]!.proj.lateral - sim.racers[0]!.proj.lateral) };
}

describe('the grid', () => {
  it('is you and the same seven rivals at every level, everyone in their own spot', () => {
    const names = rivalSpecs('easy').map((r) => r.name);
    expect(new Set(names).size).toBe(7);
    expect(new Set(names.map(habitOf)).size).toBe(7);
    for (const d of DIFFICULTIES) {
      const { specs } = cpuRace(YOU, d);
      expect(specs.slice(1).map((r) => r.name)).toEqual(names);
      expect(specs.map((r) => r.gridSlot).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    }
  });

  it('starts you near the front on Easy, mid-pack on Medium, last on Hard and Expert', () => {
    const place = (d: Difficulty) => {
      const sim = simOf(cpuRace(YOU, d).specs);
      sim.step(1 / 60, null);
      return sim.racers[0]!.place;
    };
    expect(DIFFICULTIES.map(place)).toEqual([3, 5, 8, 8]);
  });
});

describe('habits', () => {
  it('the drifter slides more than anyone at every level, the late braker never', () => {
    for (const d of ['easy', 'medium', 'expert'] as const) {
      const share = rivalSpecs(d).map((spec) => {
        let drift = 0;
        const sim = solo(spec, (s) => { if (s.racers[0]!.kart.driftDir !== 0) drift++; });
        return { habit: habitOf(spec.name), share: drift / (sim.racers[0]!.finishTime! * 60) };
      });
      const of = (h: Habit) => share.find((x) => x.habit === h)!.share;
      expect(Math.max(...share.map((x) => x.share))).toBe(of('drifter'));
      expect(of('late')).toBe(0);
    }
  });

  it('the wide one takes the outside of bends, the blocker the inside', () => {
    const outside = (spec: RacerSpec) => {
      let sum = 0, n = 0;
      solo(spec, (s) => {
        const p = s.racers[0]!.proj;
        const c = curvatureAhead(path, p.s, -4, 8);
        // left bends (+) have their outside on the right (+)
        if (Math.abs(c) > 1 / 60) { sum += p.lateral * Math.sign(c); n++; }
      });
      return sum / n;
    };
    const all = rivalSpecs('medium').map((r) => ({ habit: habitOf(r.name), at: outside(r) }));
    const sorted = [...all].sort((a, b) => a.at - b.at);
    expect(sorted.at(-1)!.habit).toBe('wide');
    expect(sorted[0]!.habit).toBe('blocker');
    expect(sorted.at(-1)!.at - sorted[0]!.at).toBeGreaterThan(4);
  });

  it('the late braker carries more speed to the hairpin than it would braking on time', () => {
    const into = (late: number) => {
      const spec = rival('medium', 'late');
      let sum = 0, n = 0;
      solo({ ...spec, ai: { ...spec.ai!, lateBrake: late, itemSkill: 0 } }, (s) => {
        const r = s.racers[0]!;
        // 10-20 m before a hairpin
        if (Math.abs(curvatureAhead(path, r.proj.s, 15, 12)) > 1 / 25 && Math.abs(curvatureAhead(path, r.proj.s, 0, 5)) < 1 / 60) { sum += forwardSpeed(r.kart); n++; }
      });
      expect(n).toBeGreaterThan(0);
      return sum / n;
    };
    expect(into(rival('medium', 'late').ai!.lateBrake!)).toBeGreaterThan(into(0) + 1);
  });

  it('the bumper leans into you alongside; on Easy it gives you room', () => {
    const side = (d: Difficulty) => faceOff(rival(d, 'bumper'), { s: 0, lateral: 0 }, { s: 0, lateral: 4.5 }, 1.6);
    expect(side('medium').touched).toBe(true);
    expect(side('expert').touched).toBe(true);
    for (const r of rivalSpecs('easy')) expect(faceOff(r, { s: 0, lateral: 0 }, { s: 0, lateral: 3 }, 1.6).touched).toBe(false);
  });

  it('the blocker moves across in front of you, whichever side you go', () => {
    for (const lateral of [-5, 5]) {
      const moved = faceOff(rival('hard', 'blocker'), { s: 0, lateral }, { s: 9, lateral: 0 }, 1.5);
      expect(moved.across).toBeLessThan(3);
    }
  });

  it('contact: harder rivals shove you off more, Easy ones give way', () => {
    const shoved = (d: Difficulty) => {
      const { sim } = faceOff(rival(d, 'drifter'), { s: 0, lateral: 0 }, { s: 0, lateral: 1.5 }, 1 / 60);
      return Math.abs(sim.racers[0]!.proj.lateral);
    };
    expect(shoved('easy')).toBeLessThan(shoved('medium'));
    expect(shoved('medium')).toBeLessThan(shoved('hard'));
    expect(shoved('hard')).toBeLessThan(shoved('expert'));
  });

  it('the hoarder only ever fires all three as an X3, in the second half of the lap', () => {
    const levels: number[] = [];
    for (const track of TRACKS) {
      const p = new TrackPath(track);
      const sim = new RaceSim(p, computeWalls(p), placePads(p), [rival('medium', 'hoarder')], { laps: 3, checkpoints: RACE_CHECKPOINTS, countdown: 0.5 });
      const r = sim.racers[0]!;
      let x3 = 0;
      for (let i = 0; i < 60 * 300 && r.finishTime === null; i++) {
        for (const e of sim.step(1 / 60, null)) {
          if (e.kind !== 'item' || e.e !== 'use') continue;
          levels.push(e.level!);
          if (e.level === 1) expect(p.wrap(r.proj.s - track.startAt * p.length) / p.length).toBeGreaterThan(0.45);
          if (e.level === 3) x3++;
        }
      }
      // about once a lap, on every track
      expect(x3).toBeGreaterThanOrEqual(2);
    }
    // always the full set: as many X3s as first taps
    expect(levels.filter((l) => l === 3).length).toBe(levels.filter((l) => l === 1).length);
  });

  it('the rocket gets a perfect start at every level, then fades', () => {
    for (const d of DIFFICULTIES) {
      const speeds: number[] = [];
      let perfect = false;
      solo(rival(d, 'rocket'), (s, ev) => {
        speeds.push(s.racers[0]!.speedScale);
        perfect ||= ev.some((e) => e.kind === 'start' && e.e.grade === 'perfect');
      });
      expect(perfect).toBe(true);
      expect(speeds[60]! - speeds.at(-60)!).toBeGreaterThan(0.05);
    }
  });
});

describe('Easy: the pack waits for you', () => {
  it('eases off when far ahead, and never drives a faster kart than yours', () => {
    const { specs, rules } = cpuRace(YOU, 'easy');
    const sim = simOf(specs, rules);
    let top = 0;
    // you never leave the grid
    for (let i = 0; i < 60 * 25; i++) {
      sim.step(1 / 60, { throttle: 0, brake: 0, steer: 0, drift: false });
      top = Math.max(top, ...sim.racers.slice(1).map((r) => r.speedScale / sim.classSpeed));
    }
    expect(top).toBeLessThanOrEqual(0.98);
    for (const r of sim.racers.slice(1)) expect(r.speedScale / sim.classSpeed).toBeLessThan(0.65);
    // your own kart is never touched
    expect(sim.racers[0]!.speedScale).toBe(sim.classSpeed);
  });
});
