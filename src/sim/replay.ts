import { GhostRecorder, type GhostLap } from './ghost.js';
import type { KartInput } from './kartPhysics.js';
import { RACE_CHECKPOINTS, RaceSim, type RacerSpec } from './raceSim.js';
import { rivalSpecs, type Difficulty } from './rivals.js';
import { rampageRivals } from './rampage.js';
import { placePads } from '../track/pads.js';
import { TrackPath } from '../track/trackPath.js';
import type { TrackDef } from '../track/tracks.js';
import { computeWalls } from '../track/walls.js';

/**
 * A time trial as a list of inputs. The simulation is deterministic, so
 * replaying these inputs from the same start reproduces the same lap times:
 * a submitted time can be checked by re-running it, instead of trusting
 * the number the browser sent.
 */
export interface Replay {
  v: typeof REPLAY_VERSION;
  track: string;
  /** the track's ruleset fingerprint (sim/ruleset.ts) the run was made under */
  ruleset: string;
  /** fixed steps per second the race was simulated at */
  hz: number;
  /** sim step at which accelerate was first pressed during the countdown (rocket start), or null */
  startPress: number | null;
  /**
   * Run-length encoded inputs, flattened as triples: steps, buttons, steer.
   * buttons = throttle | brake << 1 | drift << 2 | item << 3; steer is in 1/50ths.
   * Worst case (analog touch steering changing every frame) is ~60 KB for 3 laps.
   */
  runs: number[];
}

/**
 * Bump when the replay format changes, or when the simulation starts giving
 * different results for the same inputs in a way the ruleset fingerprint
 * (sim/ruleset.ts) can't see. Tuning and track changes are already covered
 * by the fingerprint. The server only verifies the current version.
 * v2: item button. v3: deterministic maths (core/detMath.ts), so replays
 * reproduce on every JS engine.
 */
export const REPLAY_VERSION = 3;
export const REPLAY_HZ = 60;
/** Every race and time trial starts with this countdown, in seconds. */
export const RACE_COUNTDOWN_S = 3;
/** a Rampage run never reaches a finish line: it ends when its clock does */
export const RAMPAGE_LAPS = 999;
const REPLAY_STEER_STEPS = 50;

/** Round an input to what a replay can store, so live play and replay match exactly. */
export function quantizeInput(i: KartInput): KartInput {
  return {
    throttle: i.throttle > 0.5 ? 1 : 0,
    brake: i.brake > 0.5 ? 1 : 0,
    steer: Math.round(Math.max(-1, Math.min(1, i.steer)) * REPLAY_STEER_STEPS) / REPLAY_STEER_STEPS,
    drift: i.drift,
    item: !!i.item,
  };
}

export class ReplayRecorder {
  private runs: number[] = [];
  private steps = 0;
  private startPress: number | null = null;

  constructor(private readonly track: string, private readonly ruleset: string, private readonly hz = REPLAY_HZ) {}

  /** Call before the step that will see the press. */
  pressStart() {
    if (this.startPress === null) this.startPress = this.steps;
  }

  /** Record the input used for one step (null = no input, e.g. the countdown). */
  record(i: KartInput | null) {
    const q = i ?? { throttle: 0, brake: 0, steer: 0, drift: false };
    const buttons = (q.throttle > 0.5 ? 1 : 0) | (q.brake > 0.5 ? 2 : 0) | (q.drift ? 4 : 0) | (q.item ? 8 : 0);
    const steer = Math.round(q.steer * REPLAY_STEER_STEPS);
    const n = this.runs.length;
    if (n > 0 && this.runs[n - 2] === buttons && this.runs[n - 1] === steer) this.runs[n - 3]!++;
    else this.runs.push(1, buttons, steer);
    this.steps++;
  }

  finish(): Replay {
    return { v: REPLAY_VERSION, track: this.track, ruleset: this.ruleset, hz: this.hz, startPress: this.startPress, runs: [...this.runs] };
  }
}

/**
 * Check that untrusted JSON (a score submission) is a well-formed replay of
 * this version, without running it. Returns the reason if not.
 */
export function replayProblem(r: unknown, trackId: string, maxSteps: number): string | null {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'Replay missing';
  const o = r as Record<string, unknown>;
  if (o.v !== REPLAY_VERSION) return 'This version of the game is out of date: reload the page to submit times';
  if (o.track !== trackId || o.hz !== REPLAY_HZ) return 'Replay does not match';
  const runs = o.runs;
  if (!Array.isArray(runs) || runs.length === 0 || runs.length % 3 !== 0) return 'Replay is malformed';
  let steps = 0;
  for (let i = 0; i < runs.length; i += 3) {
    const [count, buttons, steer] = [runs[i], runs[i + 1], runs[i + 2]];
    if (!Number.isInteger(count) || (count as number) < 1) return 'Replay is malformed';
    if (!Number.isInteger(buttons) || (buttons as number) < 0 || (buttons as number) > 15) return 'Replay is malformed';
    if (!Number.isInteger(steer) || Math.abs(steer as number) > REPLAY_STEER_STEPS) return 'Replay is malformed';
    steps += count as number;
    if (steps > maxSteps) return 'Replay is longer than the race';
  }
  const sp = o.startPress;
  if (sp !== null && (!Number.isInteger(sp) || (sp as number) < 0 || (sp as number) >= steps)) return 'Replay is malformed';
  return null;
}

/** One run's buttons and steer back to the input the sim saw. */
export function decodeReplayInput(buttons: number, steer: number): KartInput {
  return {
    throttle: buttons & 1,
    brake: (buttons >> 1) & 1,
    steer: steer / REPLAY_STEER_STEPS,
    drift: (buttons & 4) !== 0,
    item: (buttons & 8) !== 0,
  };
}

export interface RunReplayOptions {
  /** laps in the race (default: the track's own) */
  laps?: number;
  /** also record the whole run as a ghost, the way the game does */
  ghost?: boolean;
  /** a live race: where on a grid of `size` karts this one started */
  grid?: { size: number; slot: number };
  /** a race against the bots at this difficulty: they are re-simulated too (contact, boxes, Easy's rubber band, speed and soft walls) */
  rivals?: Difficulty;
  /** an Easy race without bots (a live room on Easy): every kart slower, soft barriers, the nudge */
  easy?: boolean;
  /** a Rampage run (sim/rampage.ts): its CPU karts re-run too, and it ends when its clock does, not at a finish line */
  rampage?: boolean;
}

/**
 * Re-simulate a run from its replay (a time trial, a live race, or a race
 * against the bots). Stops when the kart finishes, the
 * inputs run out or after `maxSteps` steps, whichever is first.
 */
export function runReplay(
  def: TrackDef,
  replay: Replay,
  countdown = RACE_COUNTDOWN_S,
  maxSteps = Infinity,
  opts: RunReplayOptions = {},
): { finished: boolean; lapTimes: number[]; totalMs: number; steps: number; ghost?: GhostLap; score?: number } {
  const path = new TrackPath(def);
  const specs: RacerSpec[] = [{ name: 'replay', color: 0, ai: null, gridSlot: opts.grid?.slot }];
  // the same rivals game.ts puts on the grid; colours and names don't touch the sim
  if (opts.rivals) specs.push(...rivalSpecs(opts.rivals, [1, 2, 3]));
  if (opts.rampage) specs.push(...rampageRivals([1, 2, 3]));
  const sim = new RaceSim(path, computeWalls(path), placePads(path), specs, {
    laps: opts.rampage ? RAMPAGE_LAPS : opts.laps ?? def.laps,
    rampage: opts.rampage,
    gridSize: opts.grid?.size,
    rubberBand: opts.rivals === 'easy',
    easy: opts.rivals === 'easy' || !!opts.easy,
    checkpoints: RACE_CHECKPOINTS,
    countdown,
  });
  const you = sim.racers[0]!;
  const dt = 1 / replay.hz;
  let step = 0;
  const runs = replay.runs;
  // ghost of the whole run: sampled after each racing step, as game.ts does
  const rec = opts.ghost ? new GhostRecorder() : null;
  let ghost: GhostLap | undefined;
  for (let r = 0; r + 2 < runs.length && you.finishTime === null && step < maxSteps; r += 3) {
    const count = runs[r]!;
    const input = decodeReplayInput(runs[r + 1]!, runs[r + 2]!);
    for (let i = 0; i < count && you.finishTime === null && step < maxSteps; i++, step++) {
      if (step === replay.startPress) sim.pressStart(you);
      sim.step(dt, input);
      if (rec && you.race.phase === 'racing') {
        const k = you.kart;
        rec.record(you.race.raceTime, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, drift: k.driftDir });
      }
    }
  }
  const lapTimes = [...you.race.lapTimes];
  const totalMs = lapTimes.reduce((a, b) => a + b, 0);
  const finished = you.finishTime !== null;
  if (sim.rampage) return { finished: sim.rampage.ended, lapTimes: [], totalMs: 0, steps: step, score: sim.rampage.score };
  if (rec && finished) ghost = rec.finish(totalMs, lapTimes);
  return { finished, lapTimes, totalMs, steps: step, ghost };
}
