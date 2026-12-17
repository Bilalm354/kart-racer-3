import { describe, expect, it } from 'vitest';
import { createKartState, type KartInput } from '../src/sim/kartPhysics';
import { ITEM_RULES } from '../src/sim/items';
import { RACE_CHECKPOINTS, RaceSim, type Racer, type SimEvent } from '../src/sim/raceSim';
import { RAMPAGE, rampageRivals, rampageSteps } from '../src/sim/rampage';
import { huntInput } from '../src/sim/rampageHunter';
import { quantizeInput, RACE_COUNTDOWN_S, RAMPAGE_LAPS, ReplayRecorder, runReplay } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { SCRAPYARD, scrapyardPinches } from '../src/track/scrapyard';
import { TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';

const DT = 1 / 60;
const path = new TrackPath(SCRAPYARD);
const walls = computeWalls(path);
const pads = placePads(path);
const IDLE: KartInput = { throttle: 0, brake: 0, steer: 0, drift: false };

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
  it('closes its loop at about 1100 m, with long sweepers and one hairpin', () => {
    expect(path.length).toBeGreaterThan(1050);
    expect(path.length).toBeLessThan(1150);
    const radii = path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature)));
    expect(Math.min(...radii)).toBeGreaterThan(SCRAPYARD.width / 2 + SCRAPYARD.verge);
    const tight = radii.map((r) => r < 25);
    expect(tight.filter((t, i) => t && !tight[(i - 1 + tight.length) % tight.length]).length).toBe(1);
  });

  it('has no straight over 120 m', () => {
    let best = 0;
    let run = 0;
    const step = path.length / path.samples.length;
    for (const p of [...path.samples, ...path.samples]) {
      run = Math.abs(p.curvature) < 1 / 400 ? run + step : 0;
      best = Math.max(best, run);
    }
    expect(best).toBeLessThan(120);
  });

  it('keeps the barriers off the road, and the pinch walls 12 m apart', () => {
    const road = computeWalls(new TrackPath({ ...SCRAPYARD, extraWalls: undefined }));
    let closest = Infinity;
    for (const w of road) for (const p of path.samples) closest = Math.min(closest, Math.hypot(p.x - w.x, p.z - w.z));
    expect(closest).toBeGreaterThan(SCRAPYARD.width / 2 + 0.5);
    // each pinch wall sits beside the road's centre at the narrow bit, no closer than 6 m
    for (const w of SCRAPYARD.extraWalls!) {
      const lat = Math.abs(path.project(w.x, w.z).lateral);
      expect(lat).toBeGreaterThan(6.4);
      expect(lat).toBeLessThan(SCRAPYARD.width / 2 + 1);
    }
    expect(scrapyardPinches(path)).toHaveLength(3);
  });

  it('the CPU karts lap for 90 s without hitting the walls or getting stuck', () => {
    const sim = newSim();
    go(sim);
    const travelled = sim.racers.map(() => 0);
    const ev: SimEvent[] = [];
    for (let i = 0; i < 90 * 60; i++) {
      const before = sim.racers.map((r) => r.proj.s);
      ev.push(...sim.step(DT, IDLE));
      sim.racers.forEach((r, j) => (travelled[j]! += path.wrap(r.proj.s - before[j]! + path.length / 2) - path.length / 2));
    }
    expect(ev.filter((e) => e.kind === 'bump' && !e.withKart && e.racer !== 0)).toHaveLength(0);
    expect(ev.filter((e) => e.kind === 'unstick' && e.racer !== 0)).toHaveLength(0);
    // and they really go round: over two laps each
    for (const d of travelled.slice(1)) expect(d).toBeGreaterThan(2 * path.length);
  });

  it('starts the CPU karts spread round the lap, not on the grid', () => {
    const sim = newSim();
    const s = sim.racers.slice(1).map((r) => r.proj.s).sort((a, b) => a - b);
    for (let i = 1; i < s.length; i++) expect(s[i]! - s[i - 1]!).toBeGreaterThan(path.length / 12);
  });
});

describe('Rampage rules', () => {
  const pinch = scrapyardPinches(path)[0]!;

  it('a boost ram from behind is a takedown (spin)', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    place(cpu, 300, 0, 28);
    place(you, 294, 0, 48);
    const ev = takedowns(stepFor(sim, 0.5));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ racer: cpu.index, by: you.index, chain: 1, how: 'spin' });
    expect(sim.rampage!.score).toBe(1);
  });

  it('a shove into a pinch wall is a takedown (wall)', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    // side by side in the narrow bit, you on its left, swerving into it
    place(cpu, pinch, 2.5, 25);
    place(you, pinch, 0.2, 25, 8);
    const ev = takedowns(stepFor(sim, 0.8));
    expect(ev).toHaveLength(1);
    expect(ev[0]!.how).toBe('wall');
  });

  it('a side nudge on an open straight is not', () => {
    const sim = newSim(1);
    go(sim);
    const [you, cpu] = sim.racers as [Racer, Racer];
    // the start straight before its pinch: the barrier is far off
    place(cpu, 10, 0, 28);
    place(you, 10, -2.1, 28, 4);
    const ev = stepFor(sim, 1.5);
    expect(ev.some((e) => e.kind === 'bump' && e.withKart)).toBe(true);
    expect(takedowns(ev)).toHaveLength(0);
  });

  it('credit for a hit runs out after the window', () => {
    const run = (ago: number) => {
      const sim = newSim(1);
      go(sim);
      const cpu = sim.racers[1]!;
      // flung at a pinch wall at 10 m/s, last hit by you `ago` seconds back
      place(cpu, pinch, 3.5, 10, 10);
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
    place(you, 294, 0, 48);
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
    expect(ahead).toBeGreaterThan(RAMPAGE.respawnAhead - 60);
    expect(ahead).toBeLessThan(RAMPAGE.respawnAhead + 30);
  });

  it('chains takedowns within 5 s up to x3, scoring the chain level, and each fills a boost', () => {
    const sim = newSim(4);
    go(sim);
    const you = sim.racers[0]!;
    const chains: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const cpu = sim.racers[i]!;
      // along pinch A's straight and pinch B's
      const s = i % 2 ? 260 : 480;
      place(cpu, s, 0, 25);
      place(you, s - 5, 0, 48);
      for (const e of takedowns(stepFor(sim, 0.4))) chains.push(e.chain);
    }
    expect(chains).toEqual([1, 2, 3, 3]);
    expect(sim.rampage!.score).toBe(1 + 2 + 3 + 3);
    expect(sim.rampage!.bestChain).toBe(3);
    expect(you.items).toBe(ITEM_RULES.maxItems);
    // a long gap starts the chain over
    stepFor(sim, RAMPAGE.chainWindow + 0.5);
    const cpu = sim.racers[1]!;
    place(cpu, 480, 0, 25);
    place(you, 475, 0, 48);
    expect(takedowns(stepFor(sim, 0.4)).map((e) => e.chain)).toEqual([1]);
  });

  it('ends after exactly 90 s of steps from GO', () => {
    const sim = newSim(2, RACE_COUNTDOWN_S);
    let ended = -1;
    for (let i = 0; i < 60 * 100 && ended < 0; i++) {
      for (const e of sim.step(DT, IDLE)) if (e.kind === 'rampageEnd') ended = sim.rampage!.steps;
    }
    expect(ended).toBe(rampageSteps(DT));
    expect(sim.player!.race.raceTime).toBeCloseTo(RAMPAGE.seconds, 6);
    expect(sim.rampage!.ended).toBe(true);
  });

  it('the hunter scores on the Scrapyard in 90 s; a do-nothing autopilot scores 0', () => {
    const hunt = newSim(RAMPAGE.rivals, RACE_COUNTDOWN_S);
    while (!hunt.rampage!.ended) hunt.step(DT, huntInput(hunt, hunt.player!));
    expect(hunt.rampage!.score).toBeGreaterThan(0);
    const cruise = newSim(RAMPAGE.rivals, RACE_COUNTDOWN_S);
    while (!cruise.rampage!.ended) cruise.step(DT, { ...cruise.driveLike(cruise.player!, { itemSkill: 0 }), item: false });
    expect(cruise.rampage!.score).toBe(0);
  });

  it('re-simulating a recorded run reproduces its score exactly', () => {
    const sim = newSim(RAMPAGE.rivals, RACE_COUNTDOWN_S);
    const rec = new ReplayRecorder(SCRAPYARD.id, 'test');
    while (!sim.rampage!.ended) {
      const input = quantizeInput(huntInput(sim, sim.player!));
      sim.step(DT, input);
      rec.record(sim.player!.givenInput);
    }
    const result = runReplay(SCRAPYARD, rec.finish(), RACE_COUNTDOWN_S, Infinity, { rampage: true });
    expect(result.finished).toBe(true);
    expect(result.score).toBe(sim.rampage!.score);
    expect(result.score).toBeGreaterThan(0);
  });
});
