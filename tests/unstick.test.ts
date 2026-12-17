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

describe('unstick', () => {
  it('a kart nosed into a barrier is put back on the road after a few seconds', () => {
    // nose into the barrier, pinned there by the throttle
    const { you, unsticks } = drive(true, () => ({ ...NO_INPUT, throttle: 1 }), UNSTICK.seconds + 3);
    expect(unsticks).toBeGreaterThan(0);
    expect(you.finishTime).toBeNull();
  });

  it('lands in the middle of the road, facing along it, stopped', () => {
    let fired = false;
    const sim = newSim(true);
    const you = sim.racers[0]!;
    for (let i = 0; i < 60 * 12 && !fired; i++) {
      fired = sim.step(1 / 60, { ...NO_INPUT, throttle: 1 }).some((e) => e.kind === 'unstick');
    }
    expect(fired).toBe(true);
    expect(Math.abs(you.proj.lateral)).toBeLessThan(0.5);
    expect(forwardSpeed(you.kart)).toBe(0);
    const t = path.frameAt(you.proj.s);
    expect(Math.sin(you.kart.yaw) * t.tx + Math.cos(you.kart.yaw) * t.tz).toBeGreaterThan(0.99);
  });

  it('never fires on a normal lap, or while reversing off the wall', () => {
    const { unsticks } = drive(false, (sim) => sim.driveLike(sim.racers[0]!, { drift: true, pace: 0.95 }), 40);
    expect(unsticks).toBe(0);
    // stopped, then holding brake: reversing keeps it moving, so no reset
    const rev = drive(true, (sim) => (sim.time < 3 ? { ...NO_INPUT, throttle: 1 } : { ...NO_INPUT, brake: 1 }), UNSTICK.seconds + 3);
    expect(rev.unsticks).toBe(0);
  });

  it('not during the countdown', () => {
    const sim = newSim(true, UNSTICK.seconds + 2);
    let n = 0;
    for (let i = 0; i < 60 * (UNSTICK.seconds + 1); i++) n += sim.step(1 / 60, NO_INPUT).filter((e) => e.kind === 'unstick').length;
    expect(n).toBe(0);
  });
});
