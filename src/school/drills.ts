import type { ItemBox } from '../sim/items';
import type { RaceSim, SimEvent } from '../sim/raceSim';
import { ITEM_RULES } from '../sim/items';
import { TrackPath } from '../track/trackPath';
import { SCHOOL, SCHOOL_PARTS as P } from '../track/school';

/**
 * The driving school's drills (docs/rivals-school-plan.md, B): a piece of the
 * school track each, one thing to do, a score and three star limits. Pure:
 * no DOM, no three.js. Nothing here is recorded or posted.
 *
 * Star limits are set with scripts/school-lab.ts: one star for a slow, sloppy
 * run, three only just inside what the example driver (school/demo.ts) does.
 */

export type DrillId = 'first-drift' | 'hairpin' | 'big-charge' | 'flick' | 's-bends' | 'rocket' | 'combo' | 'box-run' | 'final';
/** what the score is: a time (s, less is better), a speed (km/h), a gap (s, less is better) */
export type Measure = 'time' | 'speed' | 'gap';

export interface Drill {
  id: DrillId;
  name: string;
  /** what to do, in one line */
  goal: string;
  measure: Measure;
  /** the score that earns one, two and three stars */
  limits: readonly [number, number, number];
  /** where you start and where the drill ends, metres along the lap (`to` may be a lap further on) */
  from: number;
  to: number;
  /** boosts in hand at the start */
  items?: number;
  /** boost boxes: metres along the lap, metres right of the middle */
  boxes?: readonly (readonly [number, number])[];
  /** standing starts to do (Rocket start) */
  rounds?: number;
  countdown: number;
  /** bumped when a drill's piece of track changes so much that old scores don't compare: they start over */
  rev?: number;
}

const LAP = new TrackPath(SCHOOL, 3).length;
const LINE = SCHOOL.startAt * LAP;
const [e1, e2, e3] = P.esses;
const COUNTDOWN = 2;

export const DRILLS: readonly Drill[] = [
  {
    id: 'first-drift', name: 'First drift', goal: 'Slide round the whole bend in one drift.',
    measure: 'time', limits: [7.5, 5.4, 4.55], from: P.wide[0] - 62, to: P.wide[1] + 25, countdown: COUNTDOWN,
  },
  {
    id: 'hairpin', name: 'Hairpin', goal: "Drift the hairpin. Don't hit the barrier.",
    measure: 'time', limits: [8, 5.4, 4.3], from: P.hairpin[0] - 46, to: P.hairpin[1] + 28, countdown: COUNTDOWN,
  },
  {
    id: 'big-charge', name: 'Big charge', goal: 'Drift till the sparks turn purple, let go as the bend ends, and cross the line fast.',
    measure: 'speed', limits: [135, 152, 170], from: P.tight[0] - 42, to: P.tight[1] + 92, countdown: COUNTDOWN,
  },
  {
    id: 'flick', name: 'Flick', goal: 'Drift left, then straight into a drift right.',
    measure: 'gap', limits: [1, 0.35, 0.18], from: e1[0] - 62, to: e2[1] + 6, countdown: COUNTDOWN, rev: 2,
  },
  {
    id: 's-bends', name: 'S\u2011bends', goal: 'Four bends, four drifts, as fast as you can.',
    measure: 'time', limits: [12, 7.6, 6.8], from: e1[0] - 62, to: P.esses[3][1] + 20, countdown: COUNTDOWN, rev: 2,
  },
  {
    id: 'rocket', name: 'Rocket start', goal: 'Three starts. Hit BOOST right on GO!',
    measure: 'gap', limits: [0.4, 0.12, 0.05], from: P.straight[0] + 10, to: P.straight[1], rounds: 3, countdown: 3,
  },
  {
    id: 'combo', name: 'X2, then X3', goal: 'Fire an X2, grab three boxes, fire an X3.',
    measure: 'time', limits: [8, 5.5, 4.95], from: P.straight[0] + 4, to: P.straight[1], items: 2, countdown: COUNTDOWN,
    // three rows right across the road
    boxes: [88, 96, 104].flatMap((m) => [-4.5, 0, 4.5].map((side) => [P.straight[0] + m, side] as const)),
  },
  {
    id: 'box-run', name: 'Box run', goal: 'Grab three boxes, then fire an X3 on the long straight.',
    measure: 'time', limits: [23, 16, 13.8], from: e1[0] - 40, to: P.straight[1], countdown: COUNTDOWN, rev: 2,
    // a pair after each bend: enough for a miss
    boxes: [e1[1] + 4, e2[1] + 4, e3[1] + 4, P.sweep[0] - 14].flatMap((s) => [[s, -2], [s, 2.5]] as const),
  },
  {
    id: 'final', name: 'Final', goal: 'One whole lap. Use everything.',
    measure: 'time', limits: [48, 34, 27.5], from: LINE, to: LINE + LAP, countdown: COUNTDOWN, rev: 2,
    boxes: [[P.wide[0] - 25, 3], [P.wide[1] + 25, 4], [P.tight[0] - 22, -4], [P.tight[1] + 35, -3], [P.tight[1] + 65, 3], [P.sweep[0] - 12, -3], [P.straight[0] + 90, -4], [P.straight[0] + 105, 0], [P.straight[0] + 120, 4]],
  },
];

/** A timed drill gives everyone a perfect rocket start, so its stars are only about its own skill. */
export const freeStart = (d: Drill) => d.measure === 'time';

export const MAX_STARS = DRILLS.length * 3;

export const drillById = (id: string): Drill => DRILLS.find((d) => d.id === id) ?? DRILLS[0]!;

const lowerWins = (m: Measure) => m === 'time' || m === 'gap';

/** Is `a` a better score than `b`? */
export function better(d: Drill, a: number, b: number): boolean {
  return lowerWins(d.measure) ? a < b : a > b;
}

/** 0-3 stars for a score (null = never passed). */
export function starsFor(d: Drill, score: number | null): 0 | 1 | 2 | 3 {
  if (score === null) return 0;
  return d.limits.filter((l) => !better(d, l, score)).length as 0 | 1 | 2 | 3;
}

/** A score in words: "9.42 s", "0.18 s", "158 km/h". */
export function scoreText(m: Measure, score: number): string {
  if (m === 'time' || m === 'gap') return `${score.toFixed(2)} s`;
  return `${score} km/h`;
}

/** "0.63 s to three stars", or '' with all three. */
export function nextStarText(d: Drill, score: number): string {
  const n = starsFor(d, score);
  if (n === 3) return '';
  return `${scoreText(d.measure, Math.round(Math.abs(d.limits[n]! - score) * 100) / 100)} to ${['one star', 'two stars', 'three stars'][n]}`;
}

/** The boost boxes of a drill, on the road. */
export function drillBoxes(d: Drill, path: TrackPath): ItemBox[] {
  return (d.boxes ?? []).map(([at, lateral]) => {
    const s = path.wrap(at);
    const f = path.frameAt(s);
    return { s, lateral, x: f.x + f.rx * lateral, z: f.z + f.rz * lateral, respawn: 0 };
  });
}

export type DrillOutcome = { passed: true; score: number } | { passed: false; why: string };

/** what the coach says; the words depend on touch or keys (school/coach.ts) */
export type Cue = 'drift-left' | 'drift-right' | 'hold' | 'release' | 'x2' | 'x3' | 'x3-wait' | 'boxes' | null;

/** A drift this short (s) is a tap on the button, not a drift. */
const REAL_DRIFT = 0.3;
/** S-bends: a quick, tidy one between two bends counts too */
const SHORT_DRIFT = 0.12;
/** First drift: one drift has to cover this much of the bend (%) */
const WHOLE_BEND = 70;
/** seconds shown after each rocket start before the next */
const ROUND_REST = 1.1;
/** what a missed start counts as, s */
const MISSED_START = 0.5;

/** One go at a drill: watches the sim and says when it's over and how it went. */
export class DrillRun {
  /** metres driven since the start */
  travelled: number;
  outcome: DrillOutcome | null = null;
  /** Rocket start: which start this is (0-based) */
  round = 0;
  /** real drifts done, in turn: left, right, left... */
  drifts = 0;
  bestLevel = 0;
  private lastS: number;
  private driftDir: -1 | 0 | 1 = 0;
  private driftTime = 0;
  private driftFrom = 0;
  private lastDir: -1 | 0 | 1 = 0;
  private endedAt = -1;
  private flick = Infinity;
  private cover = 0;
  private x2 = false;
  private x3 = false;
  private bumped = false;
  /** Rocket start: each press so far, s from GO (negative = early, null = too late or none) */
  readonly presses: (number | null)[] = [];
  private readonly realDrift: number;
  private rest = -1;

  constructor(readonly drill: Drill, private readonly path: TrackPath) {
    this.lastS = path.wrap(drill.from);
    this.travelled = 0;
    this.realDrift = drill.id === 's-bends' ? SHORT_DRIFT : REAL_DRIFT;
  }

  /** metres along the lap, not wrapped: comparable with `drill.from` / `to` and SCHOOL_PARTS */
  get at(): number {
    return this.drill.from + this.travelled;
  }

  /** Rocket start: this start is done, set up the next one. */
  get nextRound(): boolean {
    return this.outcome === null && this.rest === 0;
  }

  startRound() {
    this.round++;
    this.rest = -1;
    this.travelled = 0;
    this.lastS = this.path.wrap(this.drill.from);
  }

  /** The state line on the HUD ("Drifts 2/4"), or ''. */
  get status(): string {
    switch (this.drill.id) {
      case 'first-drift': return `Bend drifted: ${this.cover}%`;
      case 's-bends': return `Drifts ${Math.min(4, this.drifts)}/4`;
      case 'rocket': return `Start ${this.round + 1}/${this.drill.rounds}`;
      case 'combo': return `${this.x2 ? '✓' : '○'} X2   ${this.x3 ? '✓' : '○'} X3`;
      case 'box-run': return `${this.x3 ? '✓' : '○'} X3 on the straight`;
      default: return '';
    }
  }

  /** Call after every sim step. */
  step(sim: RaceSim, events: readonly SimEvent[], dt: number) {
    if (this.outcome) return;
    const p = sim.player!;
    const racing = p.race.phase === 'racing';
    const t = p.race.raceTime;
    let ds = this.path.wrap(p.proj.s - this.lastS);
    if (ds > this.path.length / 2) ds -= this.path.length;
    this.lastS = p.proj.s;
    this.travelled += ds;

    for (const e of events) {
      if (e.racer !== p.index) continue;
      if (e.kind === 'bump' && !e.withKart) this.bumped = true;
      if (e.kind === 'item' && e.e === 'use') {
        if (e.level === 2) this.x2 = true;
        // the box run's X3 has to be on the long straight; the combo's comes after its X2 was its own
        if (e.level === 3 && (this.drill.id !== 'box-run' || this.at >= P.straight[0] - 12)) this.x3 = true;
      }
      if (e.kind === 'start' && this.drill.rounds) {
        this.presses.push(e.e.grade === 'none' ? null : p.start.pressedAt);
        this.rest = ROUND_REST;
      }
      if (e.kind === 'kart') this.onKart(e.e, t);
    }
    if (this.driftDir !== 0) {
      this.driftTime += dt;
      this.bestLevel = Math.max(this.bestLevel, p.kart.driftLevel);
      if (this.drill.id === 'first-drift' && this.driftDir === -1) {
        const [a, b] = P.wide;
        const covered = Math.min(b, this.at) - Math.max(a, this.driftFrom);
        this.cover = Math.max(this.cover, Math.min(100, Math.round((100 * covered) / (b - a))));
      }
      if (this.driftTime >= this.realDrift && this.driftDir !== this.lastDir) {
        if (this.lastDir !== 0) this.flick = Math.min(this.flick, t - this.driftTime - this.endedAt);
        // it only counts once it's a real one
        this.lastDir = this.driftDir;
        this.drifts++;
      }
    }
    if (this.rest > 0) {
      this.rest = Math.max(0, this.rest - dt);
      if (this.rest === 0 && this.presses.length >= (this.drill.rounds ?? 1)) {
        const avg = this.presses.reduce((a: number, t) => a + (t === null ? MISSED_START : Math.min(MISSED_START, Math.abs(t))), 0) / this.presses.length;
        this.end(Math.round(avg * 100) / 100);
      }
      return;
    }
    if (!racing || this.drill.rounds) return;
    if (this.drill.id === 'hairpin' && this.bumped) this.fail('You hit the barrier.');
    else if (this.drill.id === 'flick' && this.flick < Infinity) this.end(Math.round(this.flick * 100) / 100);
    else if (this.travelled >= this.drill.to - this.drill.from) this.atLine(t, Math.round(Math.hypot(p.kart.vx, p.kart.vz) * 3.6));
    else if (t > this.maxSeconds) this.fail('Out of time.');
  }

  /** a drill nobody finishes ends by itself */
  private get maxSeconds(): number {
    return this.drill.measure === 'time' ? this.drill.limits[0] * 2 : 25;
  }

  private onKart(e: { type: string; dir?: -1 | 1 }, t: number) {
    if (e.type === 'drift-start') {
      this.driftDir = e.dir!;
      this.driftTime = 0;
      this.driftFrom = this.at;
    } else if (e.type === 'drift-end') {
      if (this.driftTime >= this.realDrift) this.endedAt = t;
      this.driftDir = 0;
    }
  }

  private atLine(t: number, kmh: number) {
    const time = Math.round(t * 100) / 100;
    switch (this.drill.id) {
      case 'first-drift':
        return this.cover < WHOLE_BEND ? this.fail(this.cover ? `You drifted ${this.cover}% of the bend. Hold it for longer.` : 'No drift that time.') : this.end(time);
      case 'big-charge':
        return this.bestLevel === 0 ? this.fail('Hold the drift until it sparks.') : this.end(kmh);
      case 'flick':
        return this.fail(this.drifts ? 'Now drift the other way too.' : 'No drift that time.');
      case 's-bends':
        return this.drifts < 4 ? this.fail(`${this.drifts} of 4 drifts. One for each bend.`) : this.end(time);
      case 'combo':
        return !this.x2 ? this.fail('No X2. Tap twice, fast.') : !this.x3 ? this.fail('No X3. Tap three times, fast.') : this.end(time);
      case 'box-run':
        return this.x3 ? this.end(time) : this.fail('No X3 on the straight. Save three boosts.');
      default:
        return this.end(time);
    }
  }

  private end(score: number) {
    this.outcome = starsFor(this.drill, score) > 0 ? { passed: true, score } : { passed: false, why: `${scoreText(this.drill.measure, score)}. ${nextStarText(this.drill, score)}.` };
  }

  private fail(why: string) {
    this.outcome = { passed: false, why };
  }

  /** What the coach should say right now (first tries and the demo). */
  cue(sim: RaceSim): Cue {
    const p = sim.player!;
    if (this.outcome || p.race.phase !== 'racing') return null;
    const boost = this.boostCue(p.items, p.comboLevel, p.comboTimer);
    if (boost) return boost;
    // two bends can be in reach at once: the one being drifted, else the one coming
    const near = this.bends().filter(([a, b]) => this.at > a - 24 && this.at < b + 14);
    const bend = near.find(([, , dir]) => dir === this.driftDir) ?? near[near.length - 1];
    if (!bend) return null;
    const [, b, dir] = bend;
    if (this.driftDir === dir) {
      // purple comes before the bend ends: nothing to say until it's time to let go
      if (this.drill.id === 'big-charge') return p.kart.driftLevel < 3 ? 'hold' : this.at > b - 9 ? 'release' : null;
      return this.at > b - 9 ? 'release' : 'hold';
    }
    return this.driftDir === 0 && this.at < b - 12 ? (dir < 0 ? 'drift-left' : 'drift-right') : this.driftDir !== 0 ? 'release' : null;
  }

  private boostCue(items: number, level: number, timer: number): Cue {
    const id = this.drill.id;
    if (id === 'combo') {
      if (!this.x2) return items === 2 || (timer > 0 && level < 2 && items > 0) ? 'x2' : null;
      if (this.x3) return null;
      return items === 3 || (timer > 0 && items > 0) ? 'x3' : 'boxes';
    }
    if (id !== 'box-run' || this.x3) return null;
    const onStraight = this.at >= P.straight[0] - 12;
    if (onStraight) return items === ITEM_RULES.maxItems || (timer > 0 && items > 0) ? 'x3' : null;
    return items === ITEM_RULES.maxItems && this.at > P.sweep[1] - 60 ? 'x3-wait' : null;
  }

  /** the bends this drill drifts: from, to, side (-1 = left) */
  private bends(): [number, number, -1 | 1][] {
    const es = P.esses.map(([a, b], i): [number, number, -1 | 1] => [a, b, i % 2 ? 1 : -1]);
    switch (this.drill.id) {
      case 'first-drift': return [[...P.wide, -1]];
      case 'hairpin': return [[...P.hairpin, 1]];
      case 'big-charge': return [[...P.tight, -1]];
      case 'flick': return es.slice(0, 2);
      case 's-bends': return es;
      default: return [];
    }
  }
}
