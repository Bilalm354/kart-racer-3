import type { RacerSpec, RaceSim } from './sim/raceSim';
import { KnockoutRun, type KnockoutLap } from './sim/knockout';
import { load, save } from './services/storage';
import type { TrackDef } from './track/tracks';
import { knockoutCard, knockoutHud, lastPlace, showKnockoutBest, type KnockoutResult } from './ui/knockoutView';

export interface KnockoutHost {
  sim(): RaceSim;
  /** start the next lap: the grid and track are ready in `run` */
  nextLap(): void;
}

const BEST_KEY = 'pb:knockout';
/** the card between laps stays this long (ms), a new round's a little longer */
const CARD_MS = 2600;
const ROUND_CARD_MS = 4000;
/** last place only matters once the lap is under way: its winner starts at the back */
const WARN_FROM = 0.25;

export const knockoutBest = (): number => load<number>(BEST_KEY, 0);

/** A Knockout run in the game (docs/knockout-plan.md): one RaceSim per lap, the card between them, the last-place warning, your best. */
export class KnockoutGlue {
  run: KnockoutRun | null = null;
  /** your best before this run */
  private before = 0;
  private timer = 0;
  private warnTimer = 0;

  constructor(private readonly host: KnockoutHost) {
    document.querySelector('#knockout-card')?.addEventListener('click', () => this.go());
    window.addEventListener('keydown', (e) => {
      if (this.cardUp && !e.repeat && ['Enter', 'Space', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        e.preventDefault();
        this.go();
      }
    });
  }

  private get cardUp(): boolean {
    return this.timer !== 0;
  }

  /** The track of the lap about to start; a new run first if there's none going. */
  prepare(): TrackDef {
    this.clearCard();
    if (!this.run || this.run.over) {
      this.run = new KnockoutRun(Math.floor(Math.random() * 2 ** 40).toString(36));
      this.before = knockoutBest();
    }
    return this.run.track;
  }

  specs(you: RacerSpec, colors: readonly number[]): RacerSpec[] {
    return this.run!.specs(you, colors);
  }

  /** The first lap of a run: the only one that explains anything. */
  get firstLap(): boolean {
    return this.run?.survived === 0;
  }

  /** Laps restart often: the HUD for this one, or null once it's over. */
  showHud(on: boolean) {
    knockoutHud(on && this.run ? { round: this.run.round, lap: this.run.lap } : null);
    this.warnTimer = 0;
  }

  /** Restart, or back to the title: this run is over. */
  drop() {
    this.run = null;
    this.clearCard();
    this.showHud(false);
    showKnockoutBest(knockoutBest());
  }

  /** After each sim step; the lap's result once last place is certain. */
  tick(dt: number): KnockoutLap | null {
    const run = this.run;
    if (!run || this.cardUp) return null;
    const lap = run.settle(this.host.sim(), dt);
    if (lap) {
      lastPlace(null);
      if (run.survived > knockoutBest()) save(BEST_KEY, run.survived);
      return lap;
    }
    this.warnTimer -= dt;
    if (this.warnTimer <= 0) {
      this.warnTimer = 0.25;
      this.warn();
    }
    return null;
  }

  private warn() {
    const sim = this.host.sim();
    const you = sim.racers[0]!;
    const on = you.finishTime === null && you.place === sim.racers.length && sim.progress(you) > sim.path.length * WARN_FROM;
    lastPlace(on ? `LAST PLACE! Catch ${sim.standings()[sim.racers.length - 2]!.spec.name}` : null);
  }

  /** You're through: who went out and the next grid, then the next lap. */
  showCard(lap: KnockoutLap, colors: readonly number[]) {
    const run = this.run!;
    const specs = run.specs({ name: 'You', color: 0, ai: null }, colors);
    const pole = [...specs].sort((a, b) => b.gridSlot! - a.gridSlot!);
    const place = lap.place === 1 ? 'You won the lap, so you start last' : 'Reverse order: the winner starts last';
    knockoutCard({
      title: lap.roundWon ? 'You won the round!' : `${lap.out} is out!`,
      note: lap.roundWon ? `Next: ${run.track.name}, quicker karts` : place,
      grid: pole.map((s) => ({ name: s.name, color: s.color, you: !s.ai })),
      next: lap.roundWon ? `Round ${run.round}` : run.grid.length === 2 ? 'Final lap' : `${run.grid.length} karts left`,
    });
    this.timer = window.setTimeout(() => this.go(), lap.roundWon ? ROUND_CARD_MS : CARD_MS);
  }

  private go() {
    if (!this.cardUp) return;
    this.clearCard();
    this.host.nextLap();
  }

  private clearCard() {
    window.clearTimeout(this.timer);
    this.timer = 0;
    knockoutCard(null);
  }

  result(lap: KnockoutLap): KnockoutResult {
    const run = this.run!;
    return { survived: run.survived, won: run.won, by: lap.by, best: this.before };
  }
}
