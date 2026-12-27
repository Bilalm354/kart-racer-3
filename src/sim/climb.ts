/**
 * Climb (docs/climb-plan.md): a run of races on fresh generated tracks, each
 * against quicker CPU karts: Easy, Medium, Hard, Expert, then harder every
 * race. Top 3 goes through. One miss a run is forgiven (the same race again);
 * the next ends the run. The score is the races cleared.
 *
 * Pure like the rest of the sim: tests and scripts/climb-lab.ts play whole runs.
 */
import { generateDaily, THEME_NAMES } from '../track/daily.js';
import type { TrackDef } from '../track/tracks.js';
import { RACE_CHECKPOINTS, type RacerSpec, type RaceSim, type RaceSimOptions } from './raceSim.js';
import { RACE_COUNTDOWN_S } from './replay.js';
import { cpuRace, DIFFICULTIES, rivalSpecsAt } from './rivals.js';

export const CLIMB = {
  laps: 3,
  /** this place or better goes through */
  through: 3,
  /** misses forgiven in a run */
  retries: 1,
  /** past Expert: more top speed per race; set with scripts/climb-lab.ts */
  extraSpeed: 0.03,
} as const;

/** A race's track: generated like a daily, from any seed. */
export function climbTrack(seed: string): TrackDef {
  const { def } = generateDaily(`climb:${seed}`);
  return { ...def, id: `climb-${seed}`, name: THEME_NAMES[def.theme!], laps: CLIMB.laps };
}

/** "Easy" .. "Expert" for races 1 to 4, then "Expert +1", "Expert +2"... */
export function levelName(race: number): string {
  const d = DIFFICULTIES[Math.min(race, DIFFICULTIES.length) - 1]!;
  const name = d[0]!.toUpperCase() + d.slice(1);
  return race > DIFFICULTIES.length ? `${name} +${race - DIFFICULTIES.length}` : name;
}

export interface ClimbResult {
  /** the race just finished, 1-based */
  race: number;
  place: number;
  through: boolean;
  /** missed: seconds behind the last kart to go through */
  missedBy: number;
}

export class ClimbRun {
  /** the race on now (or next), 1-based */
  race = 1;
  /** the place in each race cleared */
  readonly places: number[] = [];
  retries: number = CLIMB.retries;
  over = false;
  track: TrackDef;

  /** `seed` picks the tracks: the same seed plays the same run of tracks. */
  constructor(private readonly seed: string) {
    this.track = climbTrack(`${seed}-1`);
  }

  get cleared(): number {
    return this.places.length;
  }

  get won(): number {
    return this.places.filter((p) => p === 1).length;
  }

  /** The grid and rules of this race: the Quick race level's own up to Expert, then Expert's with quicker karts. */
  setup(you: RacerSpec, colors?: readonly number[]): { specs: RacerSpec[]; opts: RaceSimOptions } {
    const { specs, rules } = cpuRace(you, DIFFICULTIES[Math.min(this.race, DIFFICULTIES.length) - 1]!, colors);
    const quicker = this.race > DIFFICULTIES.length ? rivalSpecsAt(this.race - 1, CLIMB.extraSpeed, colors) : null;
    return {
      specs: quicker ? specs.map((s, i) => (i ? { ...quicker[i - 1]!, gridSlot: s.gridSlot } : s)) : specs,
      opts: { laps: CLIMB.laps, checkpoints: RACE_CHECKPOINTS, countdown: RACE_COUNTDOWN_S, ...rules },
    };
  }

  /** You crossed the line (your place can't change any more): the run moves to the next race, the same one again, or ends. */
  finish(sim: RaceSim): ClimbResult {
    const order = sim.standings();
    const you = sim.racers[0]!;
    const place = order.indexOf(you) + 1;
    const through = place <= CLIMB.through;
    const line = order[CLIMB.through - 1]!;
    const result: ClimbResult = { race: this.race, place, through, missedBy: through ? 0 : (you.finishTime ?? 0) - (line.finishTime ?? 0) };
    if (through) {
      this.places.push(place);
      this.race++;
      this.track = climbTrack(`${this.seed}-${this.race}`);
    } else if (this.retries > 0) this.retries--;
    else this.over = true;
    return result;
  }
}
