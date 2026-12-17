import { describe, expect, it } from 'vitest';
import { NO_INPUT, forwardSpeed, type KartInput } from '../src/sim/kartPhysics';
import { RaceSim, UNSTICK, type SimEvent } from '../src/sim/raceSim';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const def = TRACKS[0]!;
const path = new TrackPath(def);

/** A one-kart race; `faceWall` turns the kart on the grid to face the right-hand barrier square on. */
function newSim(faceWall: boolean, countdown = 1) {
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'You', color: 0, ai: null }], { laps: 3, checkpoints: 16, countdown });
  if (faceWall) sim.racers[0]!.kart.yaw -= Math.PI / 2;
  return sim;
}

function drive(faceWall: boolean, input: (sim: RaceSim) => KartInput, seconds: number) {
  const sim = newSim(faceWall);
  const you = sim.racers[0]!;
  const events: SimEvent[] = [];
  for (let i = 0; i < 60 * (1 + seconds); i++) events.push(...sim.step(1 / 60, input(sim)));
  return { sim, you, unsticks: events.filter((e) => e.kind === 'unstick').length };
}

/** cosine between the kart's heading and the track's direction where it is */
function alongTrack(sim: RaceSim) {
  const you = sim.racers[0]!;
  const t = path.frameAt(you.proj.s);
  return Math.sin(you.kart.yaw) * t.tx + Math.cos(you.kart.yaw) * t.tz;
}

describe('wall glance', () => {
  it('a kart driven square into a barrier turns along it, the way the track runs, and drives on', () => {
    const { sim, you, unsticks } = drive(true, () => ({ ...NO_INPUT, throttle: 1 }), 5);
    expect(unsticks).toBe(0);
    expect(alongTrack(sim)).toBeGreaterThan(0.8);
    expect(forwardSpeed(you.kart)).toBeGreaterThan(10);
  });

  it('works on both sides of the road', () => {
    const sim = newSim(false);
    sim.racers[0]!.kart.yaw += Math.PI / 2;
    for (let i = 0; i < 60 * 6; i++) sim.step(1 / 60, { ...NO_INPUT, throttle: 1 });
    expect(alongTrack(sim)).toBeGreaterThan(0.8);
  });
});

describe('unstick', () => {
  it('a kart stopped mid-race is put back on the middle of the road, facing along it', () => {
    let at = -1;
    const sim = newSim(false);
    const you = sim.racers[0]!;
    // off to one side and skewed, sitting still after GO
    const f = path.frameAt(you.proj.s);
    you.kart.x += f.rx * 3;
    you.kart.z += f.rz * 3;
    you.kart.yaw += 0.6;
    you.world.teleport(you.kart.x, 0, you.kart.z);
    for (let i = 0; i < 60 * 10 && at < 0; i++) {
      if (sim.step(1 / 60, NO_INPUT).some((e) => e.kind === 'unstick')) at = sim.time;
    }
    // GO after the 1 s countdown, then UNSTICK.seconds still
    expect(at).toBeGreaterThan(1 + UNSTICK.seconds - 0.1);
    expect(at).toBeLessThan(1 + UNSTICK.seconds + 0.1);
    expect(Math.abs(you.proj.lateral)).toBeLessThan(0.5);
    expect(forwardSpeed(you.kart)).toBe(0);
    expect(alongTrack(sim)).toBeGreaterThan(0.99);
    expect(you.finishTime).toBeNull();
  });

  it('never fires on a normal lap, or while reversing', () => {
    const { unsticks } = drive(false, (sim) => sim.driveLike(sim.racers[0]!, { drift: true, pace: 0.95 }), 40);
    expect(unsticks).toBe(0);
    const rev = drive(false, (sim) => (sim.time < 1.5 ? NO_INPUT : { ...NO_INPUT, brake: 1 }), UNSTICK.seconds + 2);
    expect(rev.unsticks).toBe(0);
  });

  it('not during the countdown', () => {
    const sim = newSim(true, UNSTICK.seconds + 2);
    let n = 0;
    for (let i = 0; i < 60 * (UNSTICK.seconds + 1); i++) n += sim.step(1 / 60, NO_INPUT).filter((e) => e.kind === 'unstick').length;
    expect(n).toBe(0);
  });
});
