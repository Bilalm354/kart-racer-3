/**
 * Knockout (docs/knockout-plan.md): eight karts, and last over the line is out
 * every lap. Each lap is its own short race: everyone lines up again in
 * reverse, so the lap's winner starts last. The last kart left wins the round
 * and goes straight into the next one, on a new track against quicker karts.
 * The run ends when you're knocked out; the score is the laps you survived.
 *
 * Pure like the rest of the sim: tests and scripts/knockout-lab.ts play whole runs.
 */
import { generateDaily, THEME_NAMES } from '../track/daily.js';
import type { TrackDef } from '../track/tracks.js';
import { forwardSpeed } from './kartPhysics.js';
import { cpuBoxRespawn, RIVAL_COUNT, rivalSpecsAt } from './rivals.js';
import { RACE_CHECKPOINTS, type Racer, type RacerSpec, type RaceSim, type RaceSimOptions } from './raceSim.js';

export const KNOCKOUT = {
  karts: RIVAL_COUNT + 1,
  /** laps to win a round: one kart out per lap until one is left */
  laps: RIVAL_COUNT,
  /** rivals in round 1, on rivalSpecsAt's scale (0 Easy .. 3 Expert), and how much each round adds; set with scripts/knockout-lab.ts */
  level: -1.5,
  step: 1.6,
  /** past Expert: more top speed per level step */
  extraSpeed: 0.03,
  /** your place on the very first grid, 1 = pole */
  start: 3,
  countdown: 2,
  /** you're home but two or more karts still aren't after this long (s): last on the road is out */
  wait: 4,
} as const;

/** A round's track: generated like a daily, from any seed. */
export function knockoutTrack(seed: string): TrackDef {
  const { def } = generateDaily(`knockout:${seed}`);
  return { ...def, id: `knockout-${seed}`, name: THEME_NAMES[def.theme!] };
}

export interface KnockoutLap {
  /** who went out */
  out: string;
  youOut: boolean;
  /** your place this lap, 1-based */
  place: number;
  /** the lap was the round's last and you won it */
  roundWon: boolean;
  /** you're out: the kart that finished just ahead of you, and about how many seconds ahead */
  by: { name: string; seconds: number } | null;
}

const YOU = 0;

export class KnockoutRun {
  round = 1;
  /** lap of the round, 1-based */
  lap = 1;
  survived = 0;
  won = 0;
  over = false;
  track: TrackDef;
  /** who is on the grid, back to front: 0 is you, 1-7 the rivals */
  grid: number[];
  private homeFor = 0;

  /** `seed` picks the tracks: the same seed plays the same run of tracks. */
  constructor(private readonly seed: string) {
    this.track = knockoutTrack(`${seed}-1`);
    const back = KNOCKOUT.karts - KNOCKOUT.start;
    this.grid = Array.from({ length: RIVAL_COUNT }, (_, i) => i + 1);
    this.grid.splice(back, 0, YOU);
  }

  /** This round's rivals on rivalSpecsAt's scale. */
  get level(): number {
    return KNOCKOUT.level + (this.round - 1) * KNOCKOUT.step;
  }

  /** The karts of this lap, you first, each in their grid spot. */
  specs(you: RacerSpec, colors?: readonly number[]): RacerSpec[] {
    const rivals = rivalSpecsAt(this.level, KNOCKOUT.extraSpeed, colors);
    const all = [you, ...rivals];
    return this.grid.map((id, gridSlot) => ({ id, spec: { ...all[id]!, gridSlot } }))
      .sort((a, b) => a.id - b.id)
      .map((x) => x.spec);
  }

  static readonly simOptions: RaceSimOptions = { laps: 1, checkpoints: RACE_CHECKPOINTS, countdown: KNOCKOUT.countdown, boxRespawn: cpuBoxRespawn };

  /**
   * Call after every sim step: null until last place is certain, then the
   * lap's result, with the run already moved on to the next grid (and track).
   */
  settle(sim: RaceSim, dt: number): KnockoutLap | null {
    if (this.over) return null;
    const you = sim.racers[YOU]!;
    if (you.finishTime !== null) this.homeFor += dt;
    const racing = sim.racers.filter((r) => r.finishTime === null).length;
    if (racing > 1 && this.homeFor < KNOCKOUT.wait) return null;
    this.homeFor = 0;

    // racers are the grid's karts in id order
    const ids = [...this.grid].sort((a, b) => a - b);
    const order = sim.standings();
    const last = order[order.length - 1]!;
    const place = order.indexOf(you) + 1;
    const youOut = last === you;
    const result: KnockoutLap = { out: last.spec.name, youOut, place, roundWon: false, by: youOut ? this.beatenBy(sim, order) : null };
    if (youOut) {
      this.over = true;
      return result;
    }
    this.survived++;
    if (place === 1) this.won++;
    // reverse order: the winner at the back (slot 0)
    this.grid = order.slice(0, -1).map((r) => ids[r.index]!);
    this.lap++;
    if (this.grid.length === 1) {
      result.roundWon = true;
      this.round++;
      this.lap = 1;
      this.track = knockoutTrack(`${this.seed}-${this.round}`);
      this.grid = [YOU, ...Array.from({ length: RIVAL_COUNT }, (_, i) => i + 1)];
    }
    return result;
  }

  private beatenBy(sim: RaceSim, order: Racer[]): KnockoutLap['by'] {
    const you = order[order.length - 1]!;
    const ahead = order[order.length - 2]!;
    const metres = Math.max(0, sim.path.length - sim.progress(you));
    return { name: ahead.spec.name, seconds: metres / Math.max(15, forwardSpeed(you.kart)) };
  }
}

/** A run's score as round and lap: 17 laps survived = out on lap 4 of round 3. */
export function reached(survived: number): { round: number; lap: number } {
  return { round: Math.floor(survived / KNOCKOUT.laps) + 1, lap: (survived % KNOCKOUT.laps) + 1 };
}
