import { autopilot } from '../src/sim/autopilot';
import { seededRandom } from '../src/sim/items';
import { quantizeInput } from '../src/sim/replay';
import type { KartInput } from '../src/sim/kartPhysics';
import type { DriverHabits, Racer, RaceSim } from '../src/sim/raceSim';
import { RaceSim as Sim, RACE_CHECKPOINTS } from '../src/sim/raceSim';
import { KNOCKOUT, KnockoutRun } from '../src/sim/knockout';
import { cpuRace, type Difficulty } from '../src/sim/rivals';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import type { TrackDef } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

/**
 * Stand-ins for real players, for the race lab and the difficulty tests.
 *
 * - casual: someone's first go. Steers late and all the way, never drifts,
 *   lifts now and then, fires boosts whenever.
 * - novice: careful and steady, never drifts.
 * - expert: clean drifts, but brakes to the book.
 * - owner: as quick as the owner's best runs on the board (within a few per
 *   cent), with a wobble from race to race.
 */
export type LabDriver = 'casual' | 'novice' | 'griper' | 'expert' | 'owner';
export const LAB_DRIVERS: LabDriver[] = ['casual', 'novice', 'griper', 'expert', 'owner'];

const STYLE: Record<Exclude<LabDriver, 'casual'>, DriverHabits> = {
  novice: { drift: false, pace: 0.82, cornerCut: 0.4, itemSkill: 0.3 },
  griper: { drift: false, pace: 0.95, itemSkill: 0.3 },
  expert: { drift: true, pace: 0.99, itemSkill: 1, pass: true },
  owner: { drift: true, pace: 1.28, itemSkill: 1, pass: true },
};

/** One driver's inputs for one race; `seed` makes each race a little different. */
export function labDriver(kind: LabDriver, sim: RaceSim, you: Racer, seed: number): () => KartInput {
  const rand = seededRandom(seed * 7919 + 13);
  const pressAt = kind === 'casual' || kind === 'novice' ? Infinity : kind === 'griper' ? -0.4 : -0.3 + rand() * 0.35;
  const start = () => {
    if (sim.sinceGo < 0.1 && sim.sinceGo >= pressAt) sim.pressStart(you);
  };
  if (kind === 'casual') {
    const queue: number[] = [];
    const late = 9 + Math.floor(rand() * 7);
    let lift = 0;
    return () => {
      start();
      const steer = autopilot(you.kart, sim.path, you.proj.s, { drift: false, cornerCut: 0.4 }).steer;
      queue.push(Math.abs(steer) > 0.3 ? Math.sign(steer) : 0);
      if (rand() < 1 / 400) lift = 40 + Math.floor(rand() * 50);
      lift = Math.max(0, lift - 1);
      const item = you.items > 0 && rand() < 1 / 90;
      return quantizeInput({ throttle: lift ? 0 : 1, brake: 0, steer: queue.length > late ? queue.shift()! : 0, drift: false, item });
    };
  }
  const base = STYLE[kind];
  const off = rand();
  const style = { ...base, pace: base.pace! * (1 - 0.09 * off), wander: rand() * 1.5, cornerCut: (base.cornerCut ?? 0.9) - rand() * 0.15 };
  // even a quick player gets it wrong once or twice a race: half a second off the throttle
  let slip = 0;
  return () => {
    start();
    if (rand() < 1 / 1800) slip = 25;
    slip = Math.max(0, slip - 1);
    const input = sim.driveLike(you, style);
    return quantizeInput(slip ? { ...input, throttle: 0, item: false } : input);
  };
}

/** A whole CPU race with a lab driver at the wheel, until everyone (`untilYou`: you) is home. */
export function labRace(
  def: TrackDef, level: Difficulty, kind: LabDriver, seed = 1,
  opts: { path?: TrackPath; onStep?: (sim: RaceSim, events: ReturnType<RaceSim['step']>) => void; laps?: number; untilYou?: boolean } = {},
): { sim: RaceSim; you: Racer } {
  const path = opts.path ?? new TrackPath(def);
  const { specs, rules } = cpuRace({ name: 'You', color: 0, ai: null }, level);
  const sim = new Sim(path, computeWalls(path), placePads(path), specs, { laps: opts.laps ?? 3, checkpoints: RACE_CHECKPOINTS, countdown: 3, ...rules });
  const you = sim.racers[0]!;
  const drive = labDriver(kind, sim, you, seed);
  for (let i = 0; i < 60 * 400 && (opts.untilYou ? you.finishTime === null : sim.racers.some((r) => r.finishTime === null)); i++) {
    const events = sim.step(1 / 60, drive());
    opts.onStep?.(sim, events);
  }
  return { sim, you };
}

/** A whole Knockout run with a lab driver, until they're out (or `maxLaps` survived). */
export function labKnockout(kind: LabDriver, seed = 1, maxLaps = 60): { survived: number; seconds: number; waits: number[]; places: number[] } {
  const run = new KnockoutRun(`lab${seed}`);
  const waits: number[] = [];
  const places: number[] = [];
  let seconds = 0;
  while (!run.over && run.survived < maxLaps) {
    const path = new TrackPath(run.track);
    const sim = new Sim(path, computeWalls(path), placePads(path), run.specs({ name: 'You', color: 0, ai: null }), KnockoutRun.simOptions);
    const you = sim.racers[0]!;
    const drive = labDriver(kind, sim, you, seed * 100 + run.survived);
    for (;;) {
      sim.step(1 / 60, you.finishTime === null ? drive() : null);
      seconds += 1 / 60;
      const lap = run.settle(sim, 1 / 60);
      if (!lap) continue;
      places.push(lap.place);
      if (you.finishTime !== null) waits.push(you.race.phase === 'finished' ? sim.time - KNOCKOUT.countdown - you.finishTime : 0);
      break;
    }
  }
  return { survived: run.survived, seconds, waits, places };
}
