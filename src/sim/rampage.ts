import type { AiProfile, RacerSpec } from './raceSim.js';

/**
 * Rampage (docs/rampage-plan.md): 90 s on the Scrapyard, score = takedowns.
 * Ram a CPU kart on a boost and it wrecks at once; at normal speed you have to
 * lean on it and grind it into a barrier. It then respawns ahead of you. Pure and bit-exact like the rest of the
 * sim: RaceSim runs these rules when its `rampage` option is on, and the API
 * re-runs a replay to check a score.
 */
export const RAMPAGE = {
  /** length of a run, seconds of sim steps after GO */
  seconds: 90,
  /** CPU karts on the track: with you, 32 karts in packs of four */
  rivals: 31,
  /** karts per pack at GO; the packs start spread evenly round the lap */
  pack: 4,
  /** a rival that hits a wall this long after a hit from you is your takedown, seconds */
  creditWindow: 1.5,
  /** speed into a barrier (m/s) that wrecks a rival you hit a moment ago */
  wallSpeed: 3,
  /** touching you this recently (s) counts as being ground along: then any touch of a barrier wrecks it */
  grindWindow: 0.1,
  /** centre-to-centre distance (m) at which you hit a CPU kart: a bit more than two karts touching (KART_CONTACT) */
  reach: 2.8,
  /** closing speed (m/s) of a hit that takes a rival down on its own: it takes a boost (top speed alone closes at ~7) */
  spinSpeed: 12,
  /** bounce off you in a softer hit: next to none, so it stays on your bumper to be ground along */
  grindBounce: 0.05,
  /** ...and each step touching you it takes on this share of the speed difference, so you don't just slide past it */
  grindGrip: 0.5,
  /** seconds a rival slides loose after you last touched it, before its tyres grip again */
  knocked: 0.35,
  /** speed kept per step while sliding loose (a little drag) */
  slideKeep: 0.99,
  /** a wrecked kart is flung this much faster than you were going, and this fast straight out from the hit (m/s) */
  launch: 1.15,
  launchSide: 9,
  /** seconds a wrecked kart flies and tumbles before it respawns */
  respawn: 2.6,
  /** speed kept per step by a wrecked kart: it sails on through the air, over the walls */
  wreckKeep: 0.985,
  /** each takedown also kicks you forward with a short boost, seconds */
  takedownBoost: 0.7,
  /** a respawn lands this far ahead of you along the track, metres */
  respawnAhead: 150,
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

/** Habits, cycled through the 31 CPU karts like Quick race's rivals. */
const STYLES: Partial<AiProfile>[] = [
  { cornerCut: 0.95, lateralBias: 0, wander: 1 },
  { cornerCut: 0.6, lateralBias: 3, wander: 2.5, driftBelowRadius: 85 },
  { cornerCut: 0.8, lateralBias: -3, wander: 1.5, driftBelowRadius: 45 },
  { cornerCut: 0.7, lateralBias: -1.5, wander: 2 },
  { cornerCut: 0.9, lateralBias: 1.5, wander: 1.5, driftBelowRadius: 60 },
  { cornerCut: 0.5, lateralBias: 0, wander: 2.5, driftBelowRadius: 40 },
  { cornerCut: 0.85, lateralBias: 2, wander: 1 },
  { cornerCut: 0.75, lateralBias: -2.4, wander: 2 },
];

const NAMES = [
  'Pip', 'Rosa', 'Bolt', 'Moss', 'Juno', 'Tank', 'Fizz', 'Ziggy',
  'Dot', 'Rex', 'Nova', 'Gus', 'Kiki', 'Mabel', 'Turbo', 'Wren',
  'Ozzy', 'Pearl', 'Chip', 'Lulu', 'Bruno', 'Indi', 'Spud', 'Vera',
  'Ace', 'Fern', 'Hugo', 'Tilly', 'Max', 'Sunny', 'Biff',
];

/**
 * A touch slower than Quick race's Medium, so you can catch them: they take
 * no boost boxes in a Rampage (those are your ammo), but still drift-boost.
 */
const SPEEDS = [0.84, 0.82, 0.83, 0.825, 0.835, 0.815, 0.82, 0.83, 0.81, 0.845, 0.8];

/** The CPU karts of a run; colours and names don't touch the sim. */
export function rampageRivals(colors: number[]): RacerSpec[] {
  return NAMES.slice(0, RAMPAGE.rivals).map((name, i) => {
    const style = STYLES[i % STYLES.length]!;
    return {
      name,
      color: colors[i % colors.length]!,
      ai: {
        speed: SPEEDS[i % SPEEDS.length]!,
        pace: 0.93,
        rocketStart: 0.35,
        itemSkill: 0,
        wander: style.wander ?? 1,
        cornerCut: style.cornerCut,
        lateralBias: style.lateralBias,
        drift: true,
        driftBelowRadius: (style.driftBelowRadius ?? 70) * 0.85,
      },
    };
  });
}
