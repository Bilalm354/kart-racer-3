import type { AiProfile, RacerSpec } from './raceSim.js';

/**
 * Rampage (docs/rampage-plan.md): 90 s on the Scrapyard, score = takedowns.
 * Shunt a CPU kart into a barrier, or hit one hard enough to spin it, and it
 * wrecks, then respawns ahead of you. Pure and bit-exact like the rest of the
 * sim: RaceSim runs these rules when its `rampage` option is on, and the API
 * re-runs a replay to check a score.
 */
export const RAMPAGE = {
  /** length of a run, seconds of sim steps after GO */
  seconds: 90,
  /** CPU karts on the track */
  rivals: 8,
  /** a rival that hits a wall this long after a hit from you is your takedown, seconds */
  creditWindow: 0.8,
  /** speed into a barrier (m/s) that wrecks a rival you just hit */
  wallSpeed: 3,
  /** closing speed (m/s) of a hit that spins a rival out on its own: a boost ram */
  spinSpeed: 12,
  /** a hit at least this hard (closing m/s) knocks the rival loose: it slides with the shove instead of gripping */
  knockSpeed: 2,
  /** a knocked rival flies off at least this fast away from you (m/s), so a firm nudge can reach a wall */
  knockPush: 6,
  /** seconds a knocked rival slides before its tyres grip again */
  knocked: 0.6,
  /** speed kept per step while sliding loose (a little drag) */
  slideKeep: 0.99,
  /** share of a kart-to-kart shove (out of 2) a CPU kart takes when you hit it; you take the rest */
  shove: 1.6,
  /** seconds a wrecked kart tumbles before it respawns */
  respawn: 2,
  /** speed kept per step by a wrecked kart, coasting to a stop */
  wreckKeep: 0.95,
  /** a respawn lands this far ahead of you along the track, metres */
  respawnAhead: 120,
  /** ...at this share of its top speed */
  respawnSpeed: 0.7,
  /** a takedown this soon after the last one chains: x2, x3 */
  chainWindow: 5,
  maxChain: 3,
} as const;

export type TakedownKind = 'wall' | 'spin';

/** The run's score and chain, kept by RaceSim. */
export interface RampageState {
  /** points: each takedown scores its chain level */
  score: number;
  /** karts wrecked */
  takedowns: number;
  /** chain level of the last takedown (1..maxChain), 0 before any */
  chain: number;
  bestChain: number;
  /** sim time of the last takedown */
  lastAt: number;
  /** steps since GO */
  steps: number;
  ended: boolean;
}

export function newRampage(): RampageState {
  return { score: 0, takedowns: 0, chain: 0, bestChain: 0, lastAt: -1e9, steps: 0, ended: false };
}

/** Chain level for a takedown at `time`. */
export function nextChain(st: RampageState, time: number): number {
  return time - st.lastAt <= RAMPAGE.chainWindow ? Math.min(RAMPAGE.maxChain, st.chain + 1) : 1;
}

/** Steps in a run at this step length. */
export function rampageSteps(dt: number): number {
  return Math.round(RAMPAGE.seconds / dt);
}

/** The usual three plus five more; habits like Quick race's rivals. */
const STYLES: { name: string; style: Partial<AiProfile> }[] = [
  { name: 'Pip', style: { cornerCut: 0.95, lateralBias: 0, wander: 1 } },
  { name: 'Rosa', style: { cornerCut: 0.6, lateralBias: 1.5, wander: 2.5, driftBelowRadius: 85 } },
  { name: 'Bolt', style: { cornerCut: 0.8, lateralBias: -1.5, wander: 1.5, driftBelowRadius: 45 } },
  { name: 'Moss', style: { cornerCut: 0.7, lateralBias: -0.8, wander: 2 } },
  { name: 'Juno', style: { cornerCut: 0.9, lateralBias: 0.8, wander: 1.5, driftBelowRadius: 60 } },
  { name: 'Tank', style: { cornerCut: 0.5, lateralBias: 0, wander: 2.5, driftBelowRadius: 40 } },
  { name: 'Fizz', style: { cornerCut: 0.85, lateralBias: 1, wander: 1 } },
  { name: 'Ziggy', style: { cornerCut: 0.75, lateralBias: -1.2, wander: 2 } },
];

/**
 * A touch slower than Quick race's Medium, so you can catch them: they take
 * no boost boxes in a Rampage (those are your ammo), but still drift-boost.
 */
const SPEEDS = [0.84, 0.82, 0.83, 0.825, 0.835, 0.815, 0.82, 0.83];

/** The eight CPU karts of a run; colours and names don't touch the sim. */
export function rampageRivals(colors: number[]): RacerSpec[] {
  return STYLES.slice(0, RAMPAGE.rivals).map((r, i) => ({
    name: r.name,
    color: colors[i % colors.length]!,
    ai: {
      speed: SPEEDS[i]!,
      pace: 0.93,
      rocketStart: 0.35,
      itemSkill: 0,
      wander: r.style.wander ?? 1,
      cornerCut: r.style.cornerCut,
      lateralBias: r.style.lateralBias,
      drift: true,
      driftBelowRadius: (r.style.driftBelowRadius ?? 70) * 0.85,
    },
  }));
}
