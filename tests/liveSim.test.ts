import { describe, expect, it } from 'vitest';
import { RaceSim, type RacerSpec } from '../src/sim/raceSim';
import { ReplayRecorder, runReplay, quantizeInput } from '../src/sim/replay';
import { rivalSpecs } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const def = TRACKS[0]!;
const path = new TrackPath(def);
const walls = computeWalls(path);
const pads = placePads(path);
const OPTS = { laps: 1, checkpoints: 16, countdown: 3, gridSize: 2 };
const EXPERT = { drift: true, pace: 0.99, itemSkill: 1 };
const AI = rivalSpecs('hard', [1])[0]!.ai!;

/** The player in grid slot `slot` of a 2-kart live race, with or without a rival kart in the sim. */
function liveRace(slot: number, rival: 'none' | 'remote' | 'takeover', easy = false) {
  const me: RacerSpec = { name: 'Me', color: 0, ai: null, gridSlot: slot };
  const other: RacerSpec = { name: 'Them', color: 1, ai: null, remote: true, gridSlot: 1 - slot };
  const sim = new RaceSim(path, walls, pads, rival === 'none' ? [me] : [me, other], { ...OPTS, easy });
  const you = sim.racers[0]!;
  const them = sim.racers[1];
  const rec = new ReplayRecorder(def.id, 'test');
  for (let i = 0; i < 60 * 120 && you.finishTime === null; i++) {
    // the rival sits right on top of the player: a solid kart would shove them
    if (them && them.spec.remote) {
      sim.setRemotePose(them, { x: you.kart.x + 0.5, y: you.kart.y, z: you.kart.z, yaw: you.kart.yaw, speed: 20, drift: 0 });
      if (rival === 'takeover' && i === 600) sim.takeOver(them, AI);
    }
    const input = sim.racers[0]!.race.phase === 'countdown' ? null : quantizeInput(sim.driveLike(you, EXPERT));
    sim.step(1 / 60, input);
    // what the game records: the input as given (on Easy, before the nudge)
    rec.record(you.givenInput);
  }
  return { sim, you, them, replay: rec.finish() };
}

describe('live races', () => {
  const alone = liveRace(1, 'none');

  it('a live rival (or its AI stand-in) never touches the player', () => {
    expect(alone.you.finishTime).not.toBeNull();
    expect(liveRace(1, 'remote').you.race.lapTimes).toEqual(alone.you.race.lapTimes);
    expect(liveRace(1, 'takeover').you.race.lapTimes).toEqual(alone.you.race.lapTimes);
  });

  it('the rival shows its drift charge and boosts (sparks and flames are drawn from these)', () => {
    const sim = new RaceSim(path, walls, pads, [
      { name: 'Me', color: 0, ai: null, gridSlot: 0 },
      { name: 'Them', color: 1, ai: null, remote: true, gridSlot: 1 },
    ], OPTS);
    const them = sim.racers[1]!;
    const k = them.kart;
    sim.setRemotePose(them, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: 20, drift: 1, driftLevel: 2, boostTime: 1, boostPower: 0.9, boostStrength: 1.4 });
    sim.step(1 / 60, null);
    expect(them.kart.driftDir).toBe(1);
    expect(them.kart.driftLevel).toBe(2);
    expect(them.kart.boostPower).toBeCloseTo(0.9);
    expect(them.kart.boostStrength).toBeCloseTo(1.4);
    // an older game sends no boost: none is drawn
    sim.setRemotePose(them, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: 20, drift: 0 });
    expect(them.kart.boostPower).toBe(0);
    expect(them.kart.driftLevel).toBe(0);
  });

  it('grid slots put the karts side by side, not on top of each other', () => {
    const a = new RaceSim(path, walls, pads, [{ name: 'a', color: 0, ai: null, gridSlot: 0 }], OPTS).racers[0]!.kart;
    const b = new RaceSim(path, walls, pads, [{ name: 'b', color: 0, ai: null, gridSlot: 1 }], OPTS).racers[0]!.kart;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(3);
  });

  it('the AI takes over a dropped rival from where it was and finishes', () => {
    const sim = new RaceSim(path, walls, pads, [
      { name: 'Me', color: 0, ai: null, gridSlot: 0 },
      { name: 'Them', color: 1, ai: null, remote: true, gridSlot: 1 },
    ], OPTS);
    const them = sim.racers[1]!;
    const start = { x: them.kart.x, z: them.kart.z };
    for (let i = 0; i < 300; i++) sim.step(1 / 60, null);
    // nobody drove the remote kart: it stayed put on the grid
    expect(Math.hypot(them.kart.x - start.x, them.kart.z - start.z)).toBeLessThan(0.01);
    sim.takeOver(them, AI);
    expect(them.ghostly).toBe(true);
    for (let i = 0; i < 60 * 120 && them.finishTime === null; i++) sim.step(1 / 60, null);
    expect(them.finishTime).not.toBeNull();
    expect(them.items).toBe(0); // ghostly karts leave the boxes alone
  });

  it("a live run's replay verifies from its grid slot", () => {
    const r = runReplay(def, alone.replay, 3, Infinity, { laps: 1, grid: { size: 2, slot: 1 } });
    expect(r.lapTimes).toEqual(alone.you.race.lapTimes);
    // ...and not from another slot
    const wrong = runReplay(def, alone.replay, 3, Infinity, { laps: 1, grid: { size: 2, slot: 0 } });
    expect(wrong.lapTimes).not.toEqual(alone.you.race.lapTimes);
  });

  it("a live room on Easy: the run verifies at Easy speed, and not at normal speed", () => {
    const easy = liveRace(0, 'remote', true);
    const normal = liveRace(0, 'none');
    // every kart is slower on Easy
    expect(easy.you.race.lapTimes[0]!).toBeGreaterThan(normal.you.race.lapTimes[0]!);
    const ok = runReplay(def, easy.replay, 3, Infinity, { laps: 1, grid: { size: 2, slot: 0 }, easy: true });
    expect(ok.lapTimes).toEqual(easy.you.race.lapTimes);
    const wrong = runReplay(def, easy.replay, 3, Infinity, { laps: 1, grid: { size: 2, slot: 0 } });
    expect(wrong.lapTimes).not.toEqual(easy.you.race.lapTimes);
  });
});
