import { describe, expect, it } from 'vitest';
import { ITEM_RULES, placeItemBoxes } from '../src/sim/items';
import { createKartState, forwardSpeed } from '../src/sim/kartPhysics';
import { RaceSim, type Racer } from '../src/sim/raceSim';
import { rulesetId } from '../src/sim/ruleset';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

describe.each(TRACKS)('boost boxes on $name', (def) => {
  const path = new TrackPath(def);
  const pads = placePads(path);
  const boxes = placeItemBoxes(path, pads.map((p) => p.s));

  it('are laid out the same every time, in groups for the whole pack', () => {
    expect(placeItemBoxes(path, pads.map((p) => p.s))).toEqual(boxes);
    expect(boxes).toHaveLength(ITEM_RULES.groups * ITEM_RULES.boxesPerGroup);
    // more boxes in a group than karts in a race, so last place still gets one
    expect(ITEM_RULES.boxesPerGroup).toBeGreaterThan(4);
  });

  it('sit on the road, spread across it, away from hairpins', () => {
    const n = path.samples.length;
    for (const b of boxes) {
      expect(Math.abs(b.lateral)).toBeLessThan(def.width / 2 - 1.5);
      const i = Math.floor((b.s / path.length) * n) % n;
      expect(Math.abs(path.samples[i]!.curvature)).toBeLessThan(1 / 45);
    }
    for (let g = 0; g < ITEM_RULES.groups; g++) {
      const group = boxes.slice(g * ITEM_RULES.boxesPerGroup, (g + 1) * ITEM_RULES.boxesPerGroup);
      const lats = group.map((b) => b.lateral);
      // scattered: you have to steer for one, not just drive the line
      expect(Math.max(...lats) - Math.min(...lats)).toBeGreaterThan(def.width * 0.35);
    }
  });
});

describe('stored boosts', () => {
  const def = TRACKS[0]!;
  const path = new TrackPath(def);

  function setup(karts = 1) {
    const specs = Array.from({ length: karts }, (_, i) => ({ name: `k${i}`, color: i, ai: null }));
    const sim = new RaceSim(path, computeWalls(path), placePads(path), specs, { laps: 3, checkpoints: 16, countdown: 0.01 });
    sim.step(1 / 60, null); // past the countdown
    return sim;
  }
  /** park a kart on a box, at rest */
  function onBox(sim: RaceSim, r: Racer, box: number) {
    const b = sim.boxes[box]!;
    Object.assign(r.kart, createKartState(b.x, b.z, path.yawAt(b.s)));
    r.world.teleport(b.x, 0, b.z);
    r.proj = path.project(b.x, b.z);
  }
  const idle = { throttle: 0, brake: 0, steer: 0, drift: false };

  it('driving through a box stores a boost, and the box comes back a few seconds later', () => {
    const sim = setup();
    const you = sim.racers[0]!;
    onBox(sim, you, 0);
    const events = sim.step(1 / 60, idle);
    expect(events.some((e) => e.kind === 'item' && e.e === 'pickup')).toBe(true);
    expect(you.items).toBe(1);
    expect(sim.boxes[0]!.respawn).toBeGreaterThan(0);
    you.items = ITEM_RULES.maxItems; // full, so it doesn't take the box again as it reappears
    for (let i = 0; i < 60 * (ITEM_RULES.respawn + 0.1); i++) sim.step(1 / 60, idle);
    expect(sim.boxes[0]!.respawn).toBe(0);
  });

  it('takes every box it touches while it has room, even boxes close together', () => {
    const sim = setup();
    const you = sim.racers[0]!;
    onBox(sim, you, 0);
    sim.step(1 / 60, idle);
    onBox(sim, you, 1);
    sim.step(1 / 60, idle);
    expect(you.items).toBe(2);
    expect(sim.boxes[1]!.respawn).toBeGreaterThan(0);
  });

  it('holds at most three, and a full kart drives through without taking the box', () => {
    const sim = setup();
    const you = sim.racers[0]!;
    you.items = ITEM_RULES.maxItems;
    onBox(sim, you, 0);
    sim.step(1 / 60, idle);
    expect(you.items).toBe(ITEM_RULES.maxItems);
    expect(sim.boxes[0]!.respawn).toBe(0);
  });

  it('a press fires one boost, holding the button does not fire them all', () => {
    const sim = setup();
    const you = sim.racers[0]!;
    you.items = 3;
    for (let i = 0; i < 30; i++) sim.step(1 / 60, { ...idle, throttle: 1, item: true });
    expect(you.items).toBe(2);
    expect(you.kart.boostTime).toBeGreaterThan(0);
    sim.step(1 / 60, { ...idle, throttle: 1, item: false });
    sim.step(1 / 60, { ...idle, throttle: 1, item: true });
    expect(you.items).toBe(1);
    // boosts fired back to back add up, to a limit
    expect(you.kart.boostTime).toBeLessThanOrEqual(ITEM_RULES.maxStack);
    expect(you.kart.boostTime).toBeGreaterThan(ITEM_RULES.boost);
  });

  it('quick taps chain into x2 then x3; a slow tap starts again at x1', () => {
    const sim = setup();
    const you = sim.racers[0]!;
    const go = { ...idle, throttle: 1 };
    you.items = 3;
    const levels: number[] = [];
    const tap = () => {
      for (const e of sim.step(1 / 60, { ...go, item: true })) if (e.kind === 'item' && e.e === 'use') levels.push(e.level!);
      sim.step(1 / 60, go);
    };
    tap();
    tap();
    tap();
    expect(levels).toEqual([1, 2, 3]);
    expect(you.kart.boostStrength).toBe(ITEM_RULES.comboStrength[2]);
    you.items = 2;
    tap();
    for (let i = 0; i < 60 * ITEM_RULES.comboWindow + 2; i++) sim.step(1 / 60, go);
    tap();
    expect(levels.slice(3)).toEqual([1, 1]);
  });

  it('an x3 combo is faster than three single boosts in a row', () => {
    const top = (gap: number) => {
      const sim = setup();
      const you = sim.racers[0]!;
      const go = { ...idle, throttle: 1 };
      for (let i = 0; i < 60 * 4; i++) sim.step(1 / 60, go);
      you.items = 3;
      let best = 0;
      for (let t = 0; t < 3; t++) {
        sim.step(1 / 60, { ...go, item: true });
        for (let i = 0; i < gap; i++) best = Math.max(best, forwardSpeed(you.kart), (sim.step(1 / 60, go), 0));
      }
      for (let i = 0; i < 120; i++) {
        sim.step(1 / 60, go);
        best = Math.max(best, forwardSpeed(you.kart));
      }
      return best;
    };
    const combo = top(3);
    const singles = top(Math.ceil(60 * ITEM_RULES.comboWindow) + 2);
    expect(combo).toBeGreaterThan(singles * 1.04);
  });

  it('a stored boost takes the kart past its normal top speed', () => {
    const sim = setup();
    const you = sim.racers[0]!;
    const go = { ...idle, throttle: 1 };
    for (let i = 0; i < 60 * 4; i++) sim.step(1 / 60, go);
    const before = forwardSpeed(you.kart);
    you.items = 1;
    sim.step(1 / 60, { ...go, item: true });
    for (let i = 0; i < 40; i++) sim.step(1 / 60, go);
    expect(forwardSpeed(you.kart)).toBeGreaterThan(before * 1.2);
  });
});

describe('ruleset fingerprint', () => {
  it('is stable, and different per track', () => {
    const a = rulesetId(TRACKS[0]!);
    expect(rulesetId(TRACKS[0]!)).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(rulesetId(TRACKS[1]!)).not.toBe(a);
  });

  it('changes when the track changes, not when only its look does', () => {
    const def = TRACKS[0]!;
    const base = rulesetId(def);
    expect(rulesetId({ ...def, name: 'Renamed', palette: { ...def.palette, sky: 0 } })).toBe(base);
    expect(rulesetId({ ...def, boostPads: def.boostPads.map((p) => ({ ...p, lateral: p.lateral + 1 })) })).not.toBe(base);
  });
});
