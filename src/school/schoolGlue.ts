import type { Group, Scene } from 'three';
import { disposeObject3D } from '../render/dispose';
import type { GhostLap } from '../sim/ghost';
import type { KartInput } from '../sim/kartPhysics';
import type { RaceSim, SimEvent } from '../sim/raceSim';
import { load, save } from '../services/storage';
import { buildGate } from '../track/buildTrack';
import { SCHOOL_PARTS } from '../track/school';
import type { TrackPath } from '../track/trackPath';
import type { WallSegment } from '../track/walls';
import { coachText, startSummary, startText } from './coach';
import { armDrill, demoInput, demoPress, drillOptions, giveStart, runDrill } from './demo';
import { better, drillById, DrillRun, DRILLS, freeStart, starsFor, type Cue, type Drill, type DrillOutcome } from './drills';

export interface SchoolHost {
  scene(): Scene;
  path(): TrackPath;
  walls(): WallSegment[];
  sim(): RaceSim;
  touch(): boolean;
  /** the player drove this drill's best run: its ghost, for next time */
  recordedRun(): GhostLap;
  /** Rocket start: back to the start for the next one */
  standAgain(): void;
  toast(text: string, ms: number): void;
  /** show the example driver's hands on the stick and buttons (null: hands off) */
  showInput(input: DemoHands | null): void;
}

/** What the example driver is pressing, for the on-screen controls and the key guide. */
export interface DemoHands {
  steer: number;
  drift: boolean;
  boost: boolean;
}

export interface SchoolResult {
  drill: Drill;
  /** 1-based */
  number: number;
  outcome: DrillOutcome;
  stars: 0 | 1 | 2 | 3;
  best: number | null;
  newBest: boolean;
  /** Rocket start: how each press was, and which way to adjust */
  notes: string[];
}

/** best score per drill (`scoreKey`); the stars follow from it, so moving a limit moves the stars */
export type SchoolBests = Record<string, number>;
const BESTS_KEY = 'school:v1';
const scoreKey = (d: Drill) => (d.rev ? `${d.id}:${d.rev}` : d.id);
/** X2, then X3 kept its scores when the track moved under it, but its old ghost is off the road */
const ghostKey = (d: Drill) => `schoolrun:${d.id === 'combo' ? 'combo:2' : scoreKey(d)}`;
/** a boost press lasts a frame: light the button this long (s) */
const PRESS_GLOW = 0.18;

export const loadSchoolBests = (): SchoolBests => load<SchoolBests>(BESTS_KEY, {});
export const schoolBest = (bests: SchoolBests, d: Drill): number | null => bests[scoreKey(d)] ?? null;
export const schoolStars = (bests: SchoolBests, d: Drill) => starsFor(d, schoolBest(bests, d));
export const totalStars = (bests: SchoolBests) => DRILLS.reduce((n, d) => n + schoolStars(bests, d), 0);
/** The drill to pick first: the next without a star, else the first short of three. */
export const suggestedDrill = (bests: SchoolBests): Drill =>
  DRILLS.find((d) => schoolStars(bests, d) === 0) ?? DRILLS.find((d) => schoolStars(bests, d) < 3) ?? DRILLS[0]!;

/**
 * The game's side of the driving school (docs/rivals-school-plan.md, B): one
 * drill at a time on the school track. It hands the sim its set-up, watches
 * it (school/drills.ts), drives the "Watch" demo, says what the coach says
 * and keeps the bests. The example ghost is the demo driver's run.
 */
export class SchoolGlue {
  drill: Drill = DRILLS[0]!;
  /** the example driver has the wheel */
  demo = false;
  run: DrillRun | null = null;
  /** the example driver's run, and your own best */
  example: GhostLap | null = null;
  ownBest: GhostLap | null = null;
  private readonly examples = new Map<string, GhostLap>();
  private gate: Group | null = null;
  private glow = 0;
  private coached = false;

  constructor(private readonly host: SchoolHost) {}

  /** Which drill the next start runs, and who drives it. */
  pick(id: string, demo: boolean) {
    this.drill = drillById(id);
    this.demo = demo;
  }

  get active(): boolean {
    return this.run !== null;
  }

  simOptions() {
    return drillOptions(this.drill, this.host.path());
  }

  /** The sim is set up for `drill`: a fresh go. */
  begin() {
    const d = this.drill;
    this.end();
    armDrill(this.host.sim(), d);
    this.run = new DrillRun(d, this.host.path());
    this.coached = this.demo || schoolStars(loadSchoolBests(), d) === 0;
    let ex = this.examples.get(d.id);
    if (!ex) this.examples.set(d.id, (ex = runDrill(this.host.path(), this.host.walls(), d).ghost));
    this.example = this.demo ? null : ex;
    this.ownBest = this.demo || d.rounds ? null : load<GhostLap | null>(ghostKey(d), null);
    // the finish, unless the drill ends without one or on the track's own line
    if (d.measure !== 'gap' && d.id !== 'final') {
      this.gate = buildGate(this.host.path(), this.host.path().wrap(d.to));
      this.host.scene().add(this.gate);
    }
  }

  /** Off the school's track, or starting over. */
  end() {
    if (this.gate) {
      this.host.scene().remove(this.gate);
      disposeObject3D(this.gate);
      this.gate = null;
    }
    this.run = null;
    this.example = null;
    this.ownBest = null;
    this.glow = 0;
    this.host.showInput(null);
  }

  /** BOOST on the grid does nothing: the drill gives the rocket start, or the example driver presses it. */
  get startTaken(): boolean {
    return this.demo || freeStart(this.drill);
  }

  /** Before each sim step: a timed drill's rocket start. */
  launch() {
    if (this.run) giveStart(this.host.sim(), this.run);
  }

  /** The example driver's input this step (rocket start included). */
  drive(dt: number, show = true): KartInput {
    const sim = this.host.sim();
    const run = this.run!;
    const before = sim.player!.start.pressed;
    demoPress(sim, run);
    const input = demoInput(sim, run);
    this.glow = input.item || (!before && sim.player!.start.pressed) ? PRESS_GLOW : Math.max(0, this.glow - dt);
    if (show) this.host.showInput({ steer: input.steer, drift: input.drift, boost: this.glow > 0 });
    return input;
  }

  /** After each sim step. True the step the drill is over. */
  tick(dt: number, events: readonly SimEvent[]): boolean {
    const run = this.run;
    if (!run || run.outcome) return false;
    const sim = this.host.sim();
    run.step(sim, events, dt);
    if (run.outcome) {
      // the autopilot takes the kart
      sim.player!.finishTime = sim.player!.race.raceTime;
      this.host.showInput(null);
      return true;
    }
    if (run.nextRound) {
      this.host.standAgain();
      armDrill(this.host.sim(), this.drill);
      run.startRound();
    }
    return false;
  }

  /** Rocket start: how that press was. '' in the other drills: the coach has the screen. */
  startWords(): string {
    if (!this.drill.rounds) return '';
    return startText(this.host.sim().player!.start.pressedAt);
  }

  /** Box run before the straight: hold on to the boosts, so no TAP! */
  get saving(): boolean {
    return this.drill.id === 'box-run' && !!this.run && this.run.at < SCHOOL_PARTS.straight[0] - 12;
  }

  /** What the coach says now, and the button to pulse. */
  coach(): { text: string; cue: 'drift' | null } | null {
    if (!this.coached || !this.run) return null;
    const cue: Cue = this.run.cue(this.host.sim());
    const text = coachText(cue, this.drill.id, this.host.touch());
    return text ? { text, cue: cue === 'drift-left' || cue === 'drift-right' ? 'drift' : null } : null;
  }

  /** The drill is over: the result, a new best saved. Never for the demo. */
  finish(): SchoolResult {
    const d = this.drill;
    const outcome = this.run!.outcome!;
    const bests = loadSchoolBests();
    const old = schoolBest(bests, d);
    const newBest = outcome.passed && (old === null || better(d, outcome.score, old));
    if (outcome.passed && newBest) {
      bests[scoreKey(d)] = outcome.score;
      save(BESTS_KEY, bests);
      if (!d.rounds) save(ghostKey(d), this.host.recordedRun());
    }
    return { drill: d, number: DRILLS.indexOf(d) + 1, outcome, stars: outcome.passed ? starsFor(d, outcome.score) : 0, best: old, newBest, notes: startSummary(this.run!.presses) };
  }

  /** The drill after this one, or null after the last. */
  get next(): Drill | null {
    return DRILLS[DRILLS.indexOf(this.drill) + 1] ?? null;
  }
}
