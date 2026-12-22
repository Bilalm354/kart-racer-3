import { describe, expect, it } from 'vitest';
import { addBoost, createKartState, TUNING, type KartInput } from '../src/sim/kartPhysics';
import { ITEM_RULES } from '../src/sim/items';
import { RACE_CHECKPOINTS, RaceSim, type Racer, type SimEvent } from '../src/sim/raceSim';
import { chainLeft, RAMPAGE, rampageRivals, stepsLeft, timeBonus, trafficSpeed } from '../src/sim/rampage';
import { huntInput } from '../src/sim/rampageHunter';
import { quantizeInput, RAMPAGE_LAPS, ReplayRecorder, runReplay } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { SCRAPYARD } from '../src/track/scrapyard';
import { TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';

const DT = 1 / 60;
/** ms allowed for a whole run with 128 karts (a few seconds each, more on a busy CI machine) */
const SLOW = 60_000;
const path = new TrackPath(SCRAPYARD);
const walls = computeWalls(path);
const pads = placePads(path);
const IDLE: KartInput = { throttle: 0, brake: 0, steer: 0, drift: false };
const GAS: KartInput = { throttle: 1, brake: 0, steer: 0, drift: false };

function newSim(rivals: number = RAMPAGE.rivals, countdown = 0.01) {
  return new RaceSim(path, walls, pads, [{ name: 'you', color: 0, ai: null }, ...rampageRivals([1, 2, 3]).slice(0, rivals)], {
    laps: RAMPAGE_LAPS,
    checkpoints: RACE_CHECKPOINTS,
    countdown,
    rampage: true,
  });
}

/** Put a kart at `s` along the lap, `lat` right of the centreline, heading along the road at `speed`, plus `sideways` m/s to the right. */
function place(r: Racer, s: number, lat: number, speed: number, sideways = 0) {
  const f = path.frameAt(s);
  const yaw = path.yawAt(s);
  const x = f.x + f.rx * lat;
  const z = f.z + f.rz * lat;
  Object.assign(r.kart, createKartState(x, z, yaw));
  r.kart.vx = f.tx * speed + f.rx * sideways;
  r.kart.vz = f.tz * speed + f.rz * sideways;
  r.kart.pedal = 1;
  r.world.teleport(x, 0, z);
  r.proj = path.project(x, z);
}

/** Put your kart mid-road at `s`, flat out on a boost. */
function placeBoosting(r: Racer, s: number) {
  place(r, s, 0, TUNING.maxSpeed * TUNING.boostSpeedFactor);
  r.kart.boostPower = 1;
  addBoost(r.kart, 1);
}

/** Past the countdown. */
function go(sim: RaceSim) {
  while (sim.racers[0]!.race.phase === 'countdown') sim.step(DT, IDLE);
}

function stepFor(sim: RaceSim, seconds: number, input: (sim: RaceSim) => KartInput = () => IDLE): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) all.push(...sim.step(DT, input(sim)));
  return all;
}

const takedowns = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { kind: 'takedown' }> => e.kind === 'takedown');

describe('Scrapyard', () => {
  it('is a big, wide loop of about 2400 m with only wide turns', () => {
    expect(path.length).toBeGreaterThan(2300);
    expect(path.length).toBeLessThan(2600);
    expect(SCRAPYARD.width).toBeGreaterThanOrEqual(30);
    const radii = path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature)));
    expect(Math.min(...radii)).toBeGreaterThan(90);
  });

  it('is packed with boosts: a box group about every 100 m and a row of pads on every straight', () => {
    const sim = newSim(0);
    const groups = sim.boxes.length / ITEM_RULES.boxesPerGroup;
    expect(groups).toBeGreaterThanOrEqual(path.length / 110);
    expect(pads.length).toBeGreaterThanOrEqual(15);
    // every box and pad on the road
    for (const b of sim.boxes) expect(Math.abs(b.lateral)).toBeLessThan(SCRAPYARD.width / 2);
    for (const p of pads) expect(Math.abs(p.lateral) + p.halfWidth).toBeLessThan(SCRAPYARD.width / 2);
  });

  it('has the tyre walls right at the road edge, no pinch points, and none on the road', () => {
    expect(SCRAPYARD.verge).toBeLessThanOrEqual(1);
    expect(SCRAPYARD.extraWalls ?? []).toHaveLength(0);
    let closest = Infinity;
    for (const w of walls) for (const p of path.samples) closest = Math.min(closest, Math.hypot(p.x - w.x, p.z - w.z));
    expect(closest).toBeGreaterThan(SCRAPYARD.width / 2);
  });

  it('a lap flat out on a boost the whole way never touches a wall', () => {
    const sim = newSim(0);
    go(sim);
    const you = sim.racers[0]!;
    let fastest = 0;
    let travelled = 0;
    const ev: SimEvent[] = [];
    while (travelled < path.length + 50) {
      addBoost(you.kart, 1);
      const before = you.proj.s;
      ev.push(...sim.step(DT, sim.driveLike(you, { itemSkill: 0 })));
      travelled += path.wrap(you.proj.s - before);
      fastest = Math.max(fastest, Math.hypot(you.kart.vx, you.kart.vz));
    }
    expect(fastest).toBeGreaterThan(TUNING.maxSpeed * 1.3);
    expect(ev.filter((e) => e.kind === 'bump' && !e.withKart)).toHaveLength(0);
  });

  it('the CPU karts lap for 90 s without hitting the walls or getting stuck', () => {
    const sim = newSim();
    go(sim);
    // a run this long, so the traffic reaches its top speed
    sim.rampage!.added = 60 * 100;
    const travelled = sim.racers.map(() => 0);
    const ev: SimEvent[] = [];
    for (let i = 0; i < 90 * 60; i++) {
      const before = sim.racers.map((r) => r.proj.s);
      ev.push(...sim.step(DT, IDLE));
      sim.racers.forEach((r, j) => (travelled[j]! += path.wrap(r.proj.s - before[j]! + path.length / 2) - path.length / 2));
    }
    expect(ev.filter((e) => e.kind === 'bump' && !e.withKart && e.racer !== 0)).toHaveLength(0);
    expect(ev.filter((e) => e.kind === 'unstick' && e.racer !== 0)).toHaveLength(0);
    // and they really go round: a lap each
    for (const d of travelled.slice(1)) expect(d).toBeGreaterThan(path.length);
  }, SLOW);

  it('puts 128 karts on the track in pairs side by side, spread evenly round the lap, yours on the start line', () => {
    const sim = newSim();
    expect(sim.racers).toHaveLength(128);
    const pairs = 128 / RAMPAGE.pack;
    const start = sim.racers[0]!.proj.s;
    for (let p = 0; p < pairs; p++) {
      const [a, b] = sim.racers.slice(p * RAMPAGE.pack, (p + 1) * RAMPAGE.pack) as [Racer, Racer];
      for (const r of [a, b]) {
        const at = path.wrap(r.proj.s - start + 20);
        expect(Math.abs(at - 20 - (p * path.length) / pairs)).toBeLessThan(2);
      }
      // apart, not touching, and both on the road
      expect(Math.abs(a.proj.lateral - b.proj.lateral)).toBeGreaterThan(4);
      for (const r of [a, b]) expect(Math.abs(r.proj.lateral)).toBeLessThan(SCRAPYARD.width / 2 - 2);
    }
  });

  it('pairs stay side by side as they lap', () => {
    const sim = newSim();
    // your parked kart would break up every pair that hit it
    (sim.racers[0] as { ghostly: boolean }).ghostly = true;
    go(sim);
    stepFor(sim, 40);
    for (let i = 2; i < 128; i += 2) {
      const d = path.wrap(sim.racers[i]!.proj.s - sim.racers[i + 1]!.proj.s);
      // one of them may just have caught a boost pad, but it waits for the other
      expect(Math.min(d, path.length - d)).toBeLessThan(25);
    }
  }, SLOW);
});

describe('Rampage rules', () => {
  it('a boost ram from behind is a takedown (spin)', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    place(cpu, 300, 0, 28);
    placeBoosting(you, 294);
    const ev = takedowns(stepFor(sim, 0.5));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ racer: cpu.index, by: you.index, chain: 1, how: 'spin' });
    expect(sim.rampage!.score).toBe(1);
  });

  it('a boost ram flings the kart off faster than you, and you speed up', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    place(cpu, 300, 0, 28);
    placeBoosting(you, 296);
    let ev: SimEvent[] = [];
    let n = 0;
    while (!takedowns(ev).length && n < 60) {
      ev = sim.step(DT, GAS);
      n++;
    }
    expect(takedowns(ev)).toHaveLength(1);
    const speed = (r: Racer) => Math.hypot(r.kart.vx, r.kart.vz);
    expect(speed(cpu)).toBeGreaterThan(speed(you));
    // never slowed by the hit: a takedown kicks you on with a boost
    expect(you.kart.boostTime).toBeGreaterThan(0);
    stepFor(sim, 0.5, () => GAS);
    expect(speed(you)).toBeGreaterThan(TUNING.maxSpeed);
  });

  it('ramming one at top speed without a boost does not wreck it: it goes along on your bumper', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    place(cpu, 900, 0, TUNING.maxSpeed * cpu.spec.ai!.speed);
    place(you, 896, 0, TUNING.maxSpeed);
    const ev = stepFor(sim, 0.6, () => GAS);
    expect(cpu.hitBy).toBe(you.index);
    expect(takedowns(ev)).toHaveLength(0);
    const speed = (r: Racer) => Math.hypot(r.kart.vx, r.kart.vz);
    // you lose no speed to it, and it's been brought up to yours
    expect(speed(you)).toBeGreaterThan(TUNING.maxSpeed * 0.97);
    expect(speed(cpu)).toBeGreaterThan(TUNING.maxSpeed * 0.9);
  });

  it('only full boost speed wrecks one outright: not a slow kart at top speed, not a boost that is building or fading', () => {
    const ram = (speed: number, boostTime: number) => {
      const sim = newSim(1);
      go(sim);
      const [you, cpu] = sim.racers as [Racer, Racer];
      // just respawned, so slow: even without a boost you close at 17 m/s
      place(cpu, 900, 0, 20);
      place(you, 897, 0, speed);
      you.kart.boostTime = boostTime;
      const ev = stepFor(sim, 0.1, () => GAS);
      expect(cpu.hitBy === you.index || takedowns(ev).length > 0).toBe(true);
      return takedowns(ev).map((e) => e.how);
    };
    const full = TUNING.maxSpeed * TUNING.boostSpeedFactor;
    expect(ram(TUNING.maxSpeed, 0)).toEqual([]);
    expect(ram(TUNING.maxSpeed * 1.1, 1)).toEqual([]);
    expect(ram(full, 0)).toEqual([]);
    expect(ram(full, 1)).toEqual(['spin']);
  });

  it('a hard side hit from mid-road sends one sliding into the wall, on either side; a light one does not', () => {
    const hit = (side: 1 | -1, sideways: number) => {
      const sim = newSim(1);
      go(sim);
      const [you, cpu] = sim.racers as [Racer, Racer];
      place(cpu, 900, side * 2, 30);
      place(you, 900, side * -0.9, 32, side * sideways);
      // one knock, then you steer nowhere: the slide does the rest
      const ev = stepFor(sim, 1.5, () => GAS);
      expect(cpu.hitAt).toBeGreaterThan(0);
      return takedowns(ev).map((e) => e.how);
    };
    expect(hit(1, 12)).toEqual(['wall']);
    expect(hit(-1, 12)).toEqual(['wall']);
    expect(hit(1, 4)).toEqual([]);
  });

  it('leaning on one grinds it across the road into the wall; a brush does not', () => {
    const lean = (angle: number) => {
      const sim = newSim(1);
      go(sim);
      const [you, cpu] = sim.racers as [Racer, Racer];
      // mid-road, side by side, you on its left
      place(cpu, 900, 0, 30);
      place(you, 900, -2.6, 34);
      let touching = 0;
      const ev = stepFor(sim, 2.5, () => {
        if (sim.time - cpu.hitAt < 0.02) touching++;
        const off = you.kart.yaw - (path.yawAt(you.proj.s) - angle);
        return { ...GAS, steer: Math.max(-1, Math.min(1, Math.atan2(Math.sin(off), Math.cos(off)) * 4)) };
      });
      return { how: takedowns(ev).map((e) => e.how), touching: touching * DT };
    };
    const hard = lean(0.35);
    expect(hard.how).toEqual(['wall']);
    // a real push, not one knock
    expect(hard.touching).toBeGreaterThan(0.8);
    expect(lean(0.1).how).toEqual([]);
  });

  it('a hard shove into a wall beside it is a takedown (wall); a mere nudge is not', () => {
    const shove = (sideways: number) => {
      const sim = newSim(1);
      go(sim);
      const [you, cpu] = sim.racers as [Racer, Racer];
      // near the right-hand wall, you on its left
      place(cpu, 300, 11, 25);
      place(you, 300, 8.9, 25, sideways);
      return takedowns(stepFor(sim, 1)).map((e) => e.how);
    };
    expect(shove(9)).toEqual(['wall']);
    expect(shove(3)).toEqual([]);
  });

  it('a side nudge on an open straight is not', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    // mid-straight on a wide road: the barrier is far off
    place(cpu, 150, -6, 28);
    place(you, 150, -8.1, 28, 3);
    const ev = stepFor(sim, 1.5);
    expect(cpu.hitAt).toBeGreaterThan(0);
    expect(takedowns(ev)).toHaveLength(0);
  });

  it('credit for a hit runs out after the window', () => {
    const run = (ago: number) => {
      const sim = newSim(1);
      go(sim);
      const cpu = sim.racers[1]!;
      // flung at the wall at 10 m/s, last hit by you `ago` seconds back
      place(cpu, 300, 13.5, 10, 10);
      cpu.knocked = RAMPAGE.knocked;
      cpu.hitBy = 0;
      cpu.hitAt = sim.time - ago;
      return takedowns(stepFor(sim, 0.3)).length;
    };
    expect(run(0.2)).toBe(1);
    expect(run(RAMPAGE.creditWindow + 0.1)).toBe(0);
  });

  it('a wrecked kart touches nothing, then respawns ahead of you after 2 s, rolling', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    place(cpu, 300, 0, 28);
    placeBoosting(you, 294);
    let ev = stepFor(sim, 0.3);
    expect(takedowns(ev)).toHaveLength(1);
    expect(cpu.wreck).toBeGreaterThan(0);
    // drive straight through it: no contact
    const at = { ...cpu.kart };
    place(you, path.project(at.x, at.z).s - 3, path.project(at.x, at.z).lateral, 20);
    ev = stepFor(sim, 0.4);
    expect(ev.some((e) => e.kind === 'bump' && e.withKart)).toBe(false);
    ev = stepFor(sim, RAMPAGE.respawn);
    const respawn = ev.find((e) => e.kind === 'respawn');
    expect(respawn?.racer).toBe(cpu.index);
    expect(cpu.wreck).toBe(0);
    const ahead = path.wrap(cpu.proj.s - you.proj.s);
    expect(ahead).toBeGreaterThan(RAMPAGE.respawnAhead - 70);
    expect(ahead).toBeLessThan(RAMPAGE.respawnAhead + RAMPAGE.respawnSpan + 50);
  });

  it('chains takedowns within the window up to x3, scoring the chain level, and each fills a boost', () => {
    const sim = newSim(4);
    go(sim);
    const you = sim.racers[0]!;
    const chains: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const cpu = sim.racers[i]!;
      // along the start straight
      const s = i % 2 ? 150 : 250;
      place(cpu, s, 0, 25);
      placeBoosting(you, s - 5);
      for (const e of takedowns(stepFor(sim, 0.4))) chains.push(e.chain);
    }
    expect(chains).toEqual([1, 2, 3, 3]);
    expect(sim.rampage!.score).toBe(1 + 2 + 3 + 3);
    expect(sim.rampage!.bestChain).toBe(3);
    expect(you.items).toBe(ITEM_RULES.maxItems);
    // a long gap starts the chain over
    stepFor(sim, RAMPAGE.chainWindow + 0.5);
    const cpu = sim.racers[1]!;
    place(cpu, 250, 0, 25);
    placeBoosting(you, 245);
    expect(takedowns(stepFor(sim, 0.4)).map((e) => e.chain)).toEqual([1]);
  });

  it('ends after exactly 30 s of steps from GO without a takedown', () => {
    const sim = newSim(2, RAMPAGE.countdown);
    (sim.racers[0] as { ghostly: boolean }).ghostly = true;
    const kinds: string[] = [];
    while (!sim.rampage!.ended) {
      for (const e of sim.step(DT, IDLE)) if (['frenzy', 'overtime', 'rampageEnd'].includes(e.kind)) kinds.push(`${e.kind}@${(sim.rampage!.steps * DT).toFixed(2)}`);
    }
    expect(kinds).toEqual(['frenzy@20.00', 'rampageEnd@30.00']);
    expect(sim.player!.race.raceTime).toBeCloseTo(RAMPAGE.seconds, 6);
  });

  /** wreck racer `i` straight away */
  const wreck = (sim: RaceSim, i: number) => {
    const s = i % 2 ? 150 : 250;
    sim.racers[i]!.wreck = 0;
    place(sim.racers[i]!, s, 0, 25);
    placeBoosting(sim.racers[0]!, s - 5);
    const ev = takedowns(stepFor(sim, 0.4));
    expect(ev).toHaveLength(1);
    return ev[0]!;
  };

  it('each takedown adds time, less and less', () => {
    expect([1, 5, 6, 15, 16, 25, 26, 500].map(timeBonus)).toEqual([2, 2, 1, 1, 0.5, 0.5, 0.2, 0.2]);
    const sim = newSim(1);
    go(sim);
    const before = stepsLeft(sim.rampage!, DT) + sim.rampage!.steps;
    expect(wreck(sim, 1).bonus).toBe(2);
    expect(stepsLeft(sim.rampage!, DT) + sim.rampage!.steps).toBe(before + 120);
  });

  it('points count double from 10 s left, and stay double when the clock climbs back', () => {
    const sim = newSim(3);
    go(sim);
    expect(wreck(sim, 1).points).toBe(1);
    sim.rampage!.steps = 60 * 22 - 5; // 10 s and a few steps left
    stepFor(sim, 0.2);
    expect(sim.rampage!.frenzy).toBe(true);
    stepFor(sim, 3);
    sim.rampage!.added += 60 * 20;
    expect(wreck(sim, 2)).toMatchObject({ chain: 1, points: 2 });
    expect(wreck(sim, 3)).toMatchObject({ chain: 2, points: 4 });
    expect(stepsLeft(sim.rampage!, DT) * DT).toBeGreaterThan(RAMPAGE.frenzyAt);
    expect(sim.rampage!.score).toBe(1 + 2 + 4);
  });

  it('at 0 a live chain plays on in overtime: no more time, a shorter window each takedown, then it ends', () => {
    const sim = newSim(3);
    go(sim);
    wreck(sim, 1);
    const st = sim.rampage!;
    st.steps = 60 * 32 - 2;
    const ev = stepFor(sim, 0.1);
    expect(ev.some((e) => e.kind === 'overtime')).toBe(true);
    expect(st.ended).toBe(false);
    const added = st.added;
    expect(wreck(sim, 2)).toMatchObject({ bonus: 0, chain: 2, points: 4 });
    expect(st.window).toBeCloseTo(RAMPAGE.chainWindow - RAMPAGE.overtimeShrink);
    expect(wreck(sim, 3)).toMatchObject({ bonus: 0, chain: 3, points: 6 });
    expect(st.window).toBeCloseTo(RAMPAGE.chainWindow - 2 * RAMPAGE.overtimeShrink);
    expect(st.added).toBe(added);
    const left = chainLeft(st, sim.time);
    place(sim.racers[0]!, 150, 0, 0);
    stepFor(sim, left - 0.1);
    expect(st.ended).toBe(false);
    stepFor(sim, 0.2);
    expect(st.ended).toBe(true);
  });

  it('never runs past the longest run, however much time is on the clock', () => {
    const sim = newSim(1);
    go(sim);
    sim.rampage!.added = 60 * 1000;
    sim.rampage!.steps = 60 * RAMPAGE.maxSeconds - 10;
    stepFor(sim, 0.5);
    expect(sim.rampage!.ended).toBe(true);
  });

  it('the CPU karts speed up through the run, up to a limit you can still ram them at', () => {
    const sim = newSim(1);
    expect(trafficSpeed(sim.rampage!, DT)).toBe(1);
    sim.rampage!.steps = 60 * 30;
    expect(trafficSpeed(sim.rampage!, DT)).toBeCloseTo(1.06);
    sim.rampage!.steps = 60 * 95;
    expect(trafficSpeed(sim.rampage!, DT)).toBeCloseTo(1 + RAMPAGE.trafficMax);
    const fastest = Math.max(...rampageRivals([1, 2, 3]).map((r) => r.ai!.speed)) * (1 + RAMPAGE.trafficMax) * TUNING.maxSpeed;
    expect(TUNING.maxSpeed * TUNING.boostSpeedFactor * RAMPAGE.ramShare - fastest).toBeGreaterThan(RAMPAGE.spinSpeed * 0.8);
  });

  it('the hunter scores far more than an autopilot that just drives round', () => {
    const hunt = newSim(RAMPAGE.rivals, RAMPAGE.countdown);
    let empty = 0;
    let longest = 0;
    while (!hunt.rampage!.ended) {
      hunt.step(DT, huntInput(hunt, hunt.player!));
      // the road is never empty, however many you wreck: someone is always just ahead
      const near = hunt.racers.some((r) => r.spec.ai && r.wreck === 0 && path.wrap(r.proj.s - hunt.player!.proj.s) < 80);
      empty = near ? 0 : empty + 1;
      longest = Math.max(longest, empty);
    }
    expect(longest * DT).toBeLessThan(0.5);
    const cruise = newSim(RAMPAGE.rivals, RAMPAGE.countdown);
    while (!cruise.rampage!.ended) cruise.step(DT, { ...cruise.driveLike(cruise.player!, { itemSkill: 0 }), item: false });
    expect(hunt.rampage!.score).toBeGreaterThan(30);
    expect(hunt.rampage!.score).toBeGreaterThan(cruise.rampage!.score * 3);
  }, SLOW);

  it('re-simulating a recorded run reproduces its score exactly', () => {
    const sim = newSim(RAMPAGE.rivals, RAMPAGE.countdown);
    const rec = new ReplayRecorder(SCRAPYARD.id, 'test');
    while (!sim.rampage!.ended) {
      const input = quantizeInput(huntInput(sim, sim.player!));
      sim.step(DT, input);
      rec.record(sim.player!.givenInput);
    }
    const result = runReplay(SCRAPYARD, rec.finish(), RAMPAGE.countdown, Infinity, { rampage: true });
    expect(result.finished).toBe(true);
    expect(result.score).toBe(sim.rampage!.score);
    expect(result.score).toBeGreaterThan(0);
  }, SLOW);
});
