import type { RacerSpec, RaceSim, RaceSimOptions } from './sim/raceSim';
import { CLIMB, ClimbRun, levelName, type ClimbResult } from './sim/climb';
import { load, save } from './services/storage';
import type { TrackDef } from './track/tracks';
import { climbHud, climbWarn, showClimbBest, showClimbCard, showClimbResults } from './ui/climbView';
import type { UI } from './ui/ui';

export interface ClimbHost {
  ui: UI;
  sim(): RaceSim;
}

/** races cleared in your best run */
const BEST_KEY = 'pb:climb';

export const climbBest = (): number => load<number>(BEST_KEY, 0);

/** A Climb run in the game (docs/climb-plan.md): the race on now, the ladder between races, the last-lap warning, your best. */
export class ClimbGlue {
  run: ClimbRun | null = null;
  /** your best before this run */
  private before = 0;
  private warnTimer = 0;

  constructor(private readonly host: ClimbHost) {}

  /** The track of the race about to start; a new run first if there's none going. */
  prepare(): TrackDef {
    if (!this.run || this.run.over) {
      this.run = new ClimbRun(Math.floor(Math.random() * 2 ** 40).toString(36));
      this.before = climbBest();
    }
    return this.run.track;
  }

  setup(you: RacerSpec, colors: readonly number[]): { specs: RacerSpec[]; opts: RaceSimOptions } {
    return this.run!.setup(you, colors);
  }

  /** The first race of a run: a run counts once, and the rule is only explained here. */
  get firstRace(): boolean {
    return this.run?.race === 1 && this.run.retries === CLIMB.retries;
  }

  /** "Race 4 · Expert" */
  get label(): string {
    const race = this.run?.race ?? 1;
    return `Race ${race} · ${levelName(race)}`;
  }

  showHud(on: boolean) {
    climbHud(on && this.run ? this.run.race : null);
    this.warnTimer = 0;
  }

  /** Back to the title, or another mode: this run is over. */
  drop() {
    this.run = null;
    this.showHud(false);
    showClimbBest(climbBest());
  }

  /** On the last lap outside the top 3: who to catch. */
  tick(dt: number) {
    this.warnTimer -= dt;
    if (this.warnTimer > 0) return;
    this.warnTimer = 0.25;
    const sim = this.host.sim();
    const you = sim.racers[0]!;
    const on = you.race.phase === 'racing' && you.race.lap === CLIMB.laps && you.place > CLIMB.through;
    climbWarn(on ? `Top ${CLIMB.through} goes through! Catch ${sim.standings()[CLIMB.through - 1]!.spec.name}` : null);
  }

  /** You're home: your place decides the run. Saved now, so quitting from the ladder keeps it. */
  finish(): ClimbResult {
    climbWarn(null);
    const result = this.run!.finish(this.host.sim());
    if (this.run!.cleared > climbBest()) save(BEST_KEY, this.run!.cleared);
    return result;
  }

  /** The ladder and the way on, or the run's results. */
  show(result: ClimbResult) {
    const run = this.run!;
    if (run.over) showClimbResults(this.host.ui, run, result, this.before);
    else showClimbCard(this.host.ui, run, result, this.before);
  }
}
