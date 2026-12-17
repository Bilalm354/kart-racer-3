import type { KartInput } from './kartPhysics.js';
import { RACE_CHECKPOINTS, RaceSim, type RacerSpec } from './raceSim.js';
import { RACE_COUNTDOWN_S, decodeReplayInput, type Replay } from './replay.js';
import { rivalSpecs, type Difficulty } from './rivals.js';
import type { BoostPadSpot } from '../track/pads.js';
import type { TrackPath } from '../track/trackPath.js';
import type { WallSegment } from '../track/walls.js';

/** Give up on a kart that still hasn't finished after this long (it never should). */
const MAX_SECONDS = 600;

/**
 * Finishes a race against the CPU straight away. When the player crosses the
 * line, the whole race is re-run from their replay (the sim is
 * deterministic, so it matches what is on screen exactly) and then carried on
 * until every CPU kart is home: their real finish times, without waiting.
 * Runs in slices (`advance`) so a phone never stalls for a frame.
 */
export class RaceFinish {
  readonly sim: RaceSim;
  private step = 0;
  private run = 0;
  private left = 0;
  private input: KartInput | null = null;
  private readonly dt: number;
  private readonly maxSteps: number;
  done = false;

  constructor(
    path: TrackPath,
    walls: WallSegment[],
    pads: BoostPadSpot[],
    private readonly replay: Replay,
    opts: { laps: number; difficulty: Difficulty; countdown?: number },
  ) {
    // the same grid game.ts builds; names and colours don't touch the sim
    const specs: RacerSpec[] = [{ name: 'you', color: 0, ai: null }, ...rivalSpecs(opts.difficulty, [1, 2, 3])];
    const easy = opts.difficulty === 'easy';
    this.sim = new RaceSim(path, walls, pads, specs, {
      laps: opts.laps,
      rubberBand: easy,
      easy,
      checkpoints: RACE_CHECKPOINTS,
      countdown: opts.countdown ?? RACE_COUNTDOWN_S,
    });
    this.dt = 1 / replay.hz;
    this.maxSteps = Math.round((MAX_SECONDS + (opts.countdown ?? RACE_COUNTDOWN_S)) * replay.hz);
  }

  /** Run up to `steps` sim steps; true once every kart has finished (or it gave up). */
  advance(steps: number): boolean {
    const you = this.sim.racers[0]!;
    const runs = this.replay.runs;
    for (let n = 0; n < steps && !this.done; n++) {
      if (you.finishTime === null) {
        // the player's own inputs until they cross the line, as recorded
        if (this.left === 0) {
          if (this.run + 2 < runs.length) {
            this.left = runs[this.run]!;
            this.input = decodeReplayInput(runs[this.run + 1]!, runs[this.run + 2]!);
            this.run += 3;
          } else {
            this.input = null;
          }
        }
        if (this.left > 0) this.left--;
        if (this.step === this.replay.startPress) this.sim.pressStart(you);
        this.sim.step(this.dt, this.input);
      } else {
        // after the line the game lets the autopilot drive the player's kart: same here
        this.sim.step(this.dt, null);
      }
      this.step++;
      if (this.sim.racers.every((r) => r.finishTime !== null) || this.step >= this.maxSteps) this.done = true;
    }
    return this.done;
  }

  /** Each racer's 3-lap total in ms, by grid index (null if it never finished). */
  totals(): (number | null)[] {
    return this.sim.racers.map((r) => (r.finishTime === null ? null : r.race.lapTimes.reduce((a, b) => a + b, 0)));
  }
}
