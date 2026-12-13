import type { KartInput } from './kartPhysics';
import { RACE_CHECKPOINTS, RaceSim } from './raceSim';
import { placePads } from '../track/pads';
import { TrackPath } from '../track/trackPath';
import type { TrackDef } from '../track/tracks';
import { computeWalls } from '../track/walls';

/**
 * A time trial as a list of inputs. The simulation is deterministic, so
 * replaying these inputs from the same start reproduces the same lap times:
 * a submitted time can be checked by re-running it, instead of trusting
 * the number the browser sent.
 */
/** Bump when the replay format changes. */
export const REPLAY_VERSION = 2;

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

export const REPLAY_STEER_STEPS = 50;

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

  constructor(private readonly track: string, private readonly ruleset: string, private readonly hz = 60) {}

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

/** Re-simulate a time trial from its replay. */
export function runReplay(def: TrackDef, replay: Replay, countdown = 3): { finished: boolean; lapTimes: number[]; totalMs: number } {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'replay', color: 0, ai: null }], {
    laps: def.laps,
    checkpoints: RACE_CHECKPOINTS,
    countdown,
  });
  const you = sim.racers[0]!;
  const dt = 1 / replay.hz;
  let step = 0;
  const runs = replay.runs;
  for (let r = 0; r + 2 < runs.length; r += 3) {
    const count = runs[r]!;
    const buttons = runs[r + 1]!;
    const input: KartInput = {
      throttle: buttons & 1,
      brake: (buttons >> 1) & 1,
      steer: runs[r + 2]! / REPLAY_STEER_STEPS,
      drift: (buttons & 4) !== 0,
      item: (buttons & 8) !== 0,
    };
    for (let i = 0; i < count && you.finishTime === null; i++, step++) {
      if (step === replay.startPress) sim.pressStart(you);
      sim.step(dt, input);
    }
  }
  const lapTimes = [...you.race.lapTimes];
  return { finished: you.finishTime !== null, lapTimes, totalMs: lapTimes.reduce((a, b) => a + b, 0) };
}
