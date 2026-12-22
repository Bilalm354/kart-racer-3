import { GhostRecorder, type GhostLap } from '../sim/ghost';
import { TUNING, type KartInput } from '../sim/kartPhysics';
import { quantizeInput } from '../sim/replay';
import { RaceSim, RACE_CHECKPOINTS, type DriverHabits, type SimEvent } from '../sim/raceSim';
import { SCHOOL_PARTS as P } from '../track/school';
import type { TrackPath } from '../track/trackPath';
import type { WallSegment } from '../track/walls';
import { drillBoxes, DrillRun, freeStart, type Drill, type DrillOutcome } from './drills';

/**
 * The example driver: does every drill about as well as it can be done. Its
 * run is the example ghost you drive beside, and the "Watch" demo is this
 * driver in your kart. Also what the star limits are checked against.
 */

const STEP = 1 / 60;

/** A sim set up for a drill, standing at its start. */
export function drillSim(path: TrackPath, walls: WallSegment[], d: Drill, color = 0): RaceSim {
  const sim = new RaceSim(path, walls, [], [{ name: 'You', color, ai: null }], drillOptions(d, path));
  armDrill(sim, d);
  return sim;
}

/** The RaceSim options of a drill. */
export function drillOptions(d: Drill, path: TrackPath) {
  return { laps: 999, checkpoints: RACE_CHECKPOINTS, countdown: d.countdown, startAt: path.wrap(d.from), gridBack: 0, boxes: drillBoxes(d, path) };
}

/** Boosts in hand at the start. */
export function armDrill(sim: RaceSim, d: Drill) {
  sim.player!.items = d.items ?? 0;
}

const HABITS: DriverHabits = { drift: true, pace: 1.28, cornerCut: 0.9 };

/** Where the example driver holds DRIFT, metres along the lap, and which way (-1 = left); null leaves it to the autopilot. */
function driftHere(sim: RaceSim, run: DrillRun): -1 | 0 | 1 | null {
  const at = run.at;
  const k = sim.player!.kart;
  const [e1, e2] = P.esses;
  switch (run.drill.id) {
    case 'first-drift':
      return at > P.wide[0] - 14 && at < P.wide[1] - 1 ? -1 : 0;
    case 'big-charge':
      return at > P.tight[0] - 11 && at < P.tight[1] + 16 && (k.driftLevel < 3 || at < P.tight[1] - 4) && !(k.boostTime > 0) ? -1 : 0;
    case 'flick':
      if (at < e1[0] - 6) return 0;
      if (at < e1[1] - 5) return -1;
      // one frame off the button, then the other way
      return k.driftDir === -1 ? 0 : at < e2[1] ? 1 : 0;
    default:
      return null;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Stick position that holds the kart on a line `lateral` m right of the middle in a drift to `dir`. */
function driftSteer(sim: RaceSim, dir: -1 | 1, lateral: number): number {
  const p = sim.player!;
  const k = p.kart;
  const v = Math.hypot(k.vx, k.vz);
  const f = sim.path.frameAt(p.proj.s + 6 + v * 0.4);
  const tx = f.x + f.rx * lateral - k.x;
  const tz = f.z + f.rz * lateral - k.z;
  const go = Math.atan2(k.vx, k.vz);
  const off = Math.atan2(Math.sin(k.yaw - go), Math.cos(k.yaw - go));
  const heading = go + off * 0.3;
  const right = tx * -Math.cos(heading) + tz * Math.sin(heading);
  const bend = ((2 * right) / Math.max(1, tx * tx + tz * tz)) * dir; // + = into the drift
  const r = 1 / Math.max(1e-4, Math.abs(bend));
  const T = TUNING;
  if (bend <= 0) return -dir;
  return dir * (r <= T.driftRadius ? clamp((T.driftRadius - r) / (T.driftRadius - T.driftRadiusIn), 0, 1) : -clamp((r - T.driftRadius) / (T.driftRadiusOut - T.driftRadius), 0, 1));
}

/** What the example driver does this step (press the rocket start itself: `demoPress`). */
export function demoInput(sim: RaceSim, run: DrillRun): KartInput {
  const p = sim.player!;
  const id = run.drill.id;
  const boxes = id === 'combo' || id === 'box-run' || id === 'final';
  const input: KartInput = { ...sim.driveLike(p, { ...HABITS, ...(id === 's-bends' ? { pace: 1.05 } : {}), itemSkill: boxes ? 1 : 0 }), item: false };
  const drift = driftHere(sim, run);
  if (drift !== null) {
    input.drift = drift !== 0;
    if (drift !== 0) {
      input.brake = 0;
      input.throttle = 1;
      input.steer = p.kart.driftDir === drift ? driftSteer(sim, drift, drift * 1.5) : drift * 0.7;
    }
  }
  const chain = p.comboTimer > 0 && p.items > 0;
  let fire = false;
  if (id === 'combo') fire = p.items === 3 || chain || (run.travelled < 60 && p.items === 2);
  else if (id === 'box-run') fire = run.at > P.straight[0] - 8 && (p.items === 3 || chain);
  else if (id === 'final') fire = p.items > 0 && (chain || sim.wantsItem(p, 1));
  return quantizeInput({ ...input, item: fire && !p.itemHeld });
}

const pressOnGo = (sim: RaceSim) => {
  if (!sim.player!.start.pressed && sim.sinceGo >= -0.02 && sim.sinceGo < 0.1) sim.pressStart(sim.player!);
};

/** The rocket start a timed drill gives to whoever drives. Call before every sim step. */
export function giveStart(sim: RaceSim, run: DrillRun) {
  if (freeStart(run.drill)) pressOnGo(sim);
}

/** The example driver's own press on GO, in the Rocket start drill. */
export function demoPress(sim: RaceSim, run: DrillRun) {
  if (run.drill.rounds) pressOnGo(sim);
}

export interface DemoRun {
  outcome: DrillOutcome;
  ghost: GhostLap;
}

/** Drive a whole drill with `drive` (the example driver by default). ~10 ms. */
export function runDrill(path: TrackPath, walls: WallSegment[], d: Drill, drive = demoInput, press = demoPress, onStep?: (sim: RaceSim, run: DrillRun, e: SimEvent[]) => void): DemoRun {
  let sim = drillSim(path, walls, d);
  const run = new DrillRun(d, path);
  const rec = new GhostRecorder();
  let ghost: GhostLap | null = null;
  for (let i = 0; i < 60 * 120 && !run.outcome; i++) {
    giveStart(sim, run);
    press(sim, run);
    const events = sim.step(STEP, drive(sim, run));
    run.step(sim, events, STEP);
    onStep?.(sim, run, events);
    const p = sim.player!;
    const k = p.kart;
    if (p.race.phase === 'racing' && !ghost) rec.record(p.race.raceTime, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, drift: k.driftDir });
    if (run.nextRound) {
      ghost ??= rec.finish(Math.round(p.race.raceTime * 1000));
      sim = drillSim(path, walls, d);
      run.startRound();
    }
  }
  ghost ??= rec.finish(Math.round(sim.player!.race.raceTime * 1000));
  return { outcome: run.outcome ?? { passed: false, why: 'never finished' }, ghost };
}
