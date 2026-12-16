import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/sim/autopilot';
import { EASY_RULES, easySteer } from '../src/sim/easy';
import { applyResolvedMovement, createKartState, type KartInput } from '../src/sim/kartPhysics';
import { RACE_CHECKPOINTS, RaceSim } from '../src/sim/raceSim';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

/**
 * A new player: holds the (auto) throttle, never brakes or drifts, steers
 * along the road. `lag` frames of reaction and an on/off stick make it sloppy.
 */
function newPlayer(def: (typeof TRACKS)[number], easy: boolean, lag: number) {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'You', color: 0, ai: null }], {
    laps: def.laps, checkpoints: RACE_CHECKPOINTS, countdown: 1, easy,
  });
  const you = sim.racers[0]!;
  const queue: number[] = [];
  let hits = 0;
  for (let i = 0; i < 60 * 400 && you.finishTime === null; i++) {
    const steer = autopilot(you.kart, path, you.proj.s, { drift: false, cornerCut: 0.5 }).steer;
    queue.push(lag ? (Math.abs(steer) > 0.3 ? Math.sign(steer) : 0) : steer);
    const input: KartInput = { throttle: 1, brake: 0, steer: queue.length > lag ? queue.shift()! : 0, drift: false };
    for (const e of sim.step(1 / 60, input)) if (e.kind === 'bump') hits++;
  }
  return { finished: you.finishTime !== null, hits };
}

describe.each(TRACKS)('Easy on $name', (def) => {
  it('a non-drifter who never brakes makes every corner without touching a barrier', () => {
    const r = newPlayer(def, true, 0);
    expect(r.finished).toBe(true);
    expect(r.hits).toBe(0);
  });

  it('a sloppy steerer hits far fewer barriers than in a normal race', () => {
    const normal = newPlayer(def, false, 15);
    const easy = newPlayer(def, true, 15);
    expect(easy.finished).toBe(true);
    expect(easy.hits).toBeLessThan(normal.hits / 2);
  });
});

describe('Easy nudge', () => {
  const def = TRACKS[0]!;
  const path = new TrackPath(def);
  const s = def.startAt * path.length;
  const f = path.frameAt(s);
  const yaw = path.yawAt(s);
  const kartAt = (lateral: number, turn: number) => {
    const k = createKartState(f.x + f.rx * lateral, f.z + f.rz * lateral, yaw + turn);
    k.vx = Math.sin(k.yaw) * 28;
    k.vz = Math.cos(k.yaw) * 28;
    return k;
  };
  const input = (steer: number): KartInput => ({ throttle: 1, brake: 0, steer, drift: false });

  it('leaves the stick alone in the middle of the road', () => {
    const k = kartAt(0, 0);
    expect(easySteer(path, k, path.project(k.x, k.z), input(0.3)).steer).toBe(0.3);
  });

  it('steers away from a barrier the kart is heading for, but a full opposite steer still wins', () => {
    // right of centre and pointing further right (yaw decreasing = right)
    const k = kartAt(def.width / 2 - 2, -0.3);
    const proj = path.project(k.x, k.z);
    expect(easySteer(path, k, proj, input(0)).steer).toBeLessThan(0);
    const full = easySteer(path, k, proj, input(1)).steer;
    expect(full).toBeGreaterThanOrEqual(1 - EASY_RULES.nudgeMax);
    expect(full).toBeLessThan(1);
  });
});

describe('Easy barriers', () => {
  it('a glancing hit keeps most of the speed instead of bouncing off', () => {
    const hit = (soft: number) => {
      const k = createKartState();
      // 30 m/s at 30° into a wall whose normal is -x
      k.vx = 30 * Math.sin(Math.PI / 6);
      k.vz = 30 * Math.cos(Math.PI / 6);
      applyResolvedMovement(k, { x: 1, y: 0, z: 1 }, { x: 0, y: 0, z: 1 }, true, 1 / 60, { x: -1, z: 0 }, soft);
      return { speed: Math.hypot(k.vx, k.vz), vx: k.vx };
    };
    const soft = hit(EASY_RULES.wallKeep);
    const hard = hit(0);
    expect(soft.speed).toBeGreaterThanOrEqual(30 * EASY_RULES.wallKeep - 1e-9);
    expect(soft.speed).toBeGreaterThan(hard.speed);
    expect(soft.vx).toBeCloseTo(0, 9); // no bounce back off the wall
  });
});

describe('Easy replays', () => {
  it('record the input as given, so the re-run (which nudges again) finishes the same', async () => {
    const { ReplayRecorder, quantizeInput, runReplay } = await import('../src/sim/replay');
    const def = TRACKS[0]!;
    const path = new TrackPath(def);
    const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'You', color: 0, ai: null }], {
      laps: 1, checkpoints: RACE_CHECKPOINTS, countdown: 3, easy: true,
    });
    const you = sim.racers[0]!;
    const rec = new ReplayRecorder(def.id, 'test');
    const queue: number[] = [];
    let nudged = 0;
    for (let i = 0; i < 60 * 200 && you.finishTime === null; i++) {
      // a sloppy steerer, so the nudge has work to do
      const steer = autopilot(you.kart, path, you.proj.s, { drift: false, cornerCut: 0.5 }).steer;
      if (you.race.phase !== 'countdown') queue.push(Math.abs(steer) > 0.3 ? Math.sign(steer) : 0);
      const input = you.race.phase === 'countdown' ? null : quantizeInput({ throttle: 1, brake: 0, steer: queue.length > 15 ? queue.shift()! : 0, drift: false });
      sim.step(1 / 60, input);
      if (you.lastInput.steer !== you.givenInput.steer) nudged++;
      rec.record(you.givenInput);
    }
    expect(you.finishTime).not.toBeNull();
    expect(nudged).toBeGreaterThan(0);
    const r = runReplay(def, rec.finish(), 3, Infinity, { laps: 1, easy: true });
    expect(r.finished).toBe(true);
    expect(r.lapTimes).toEqual(you.race.lapTimes);
  });
});
