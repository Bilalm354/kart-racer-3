import type { RacerSpec } from './raceSim.js';

/**
 * Rampage (docs/rampage-plan.md): 90 s on the Scrapyard, score = takedowns.
 * Ram a CPU kart at full boost speed and it wrecks at once; any slower and you
 * need a wall: a side hit sends it sliding across the road, one from behind
 * sticks to your bumper to be ground along. It then respawns ahead of you. Pure
 * and bit-exact like the rest of the sim: RaceSim runs these rules when its `rampage` option is on, and the API
 * re-runs a replay to check a score.
 */
export const RAMPAGE = {
  /** length of a run, seconds of sim steps after GO */
  seconds: 90,
  /** CPU karts on the track: with you, 128 karts in 64 pairs, one about every 38 m */
  rivals: 127,
  /** karts per pack at GO; the packs start spread evenly round the lap */
  pack: 2,
  /** a pair stays side by side: speed share gained per metre behind your partner, at most `pairNudge`, within `pairRange` m */
  pairPull: 0.01,
  pairNudge: 0.06,
  pairRange: 80,
  /** a rival that hits a wall this long after a hit from you is your takedown, seconds */
  creditWindow: 1.5,
  /** speed into a barrier (m/s) that wrecks a rival you hit a moment ago */
  wallSpeed: 3,
  /** touching you this recently (s) counts as being ground along: then any touch of a barrier wrecks it */
  grindWindow: 0.1,
  /** centre-to-centre distance (m) at which you hit a CPU kart: a bit more than two karts touching (KART_CONTACT) */
  reach: 2.8,
  /** closing speed (m/s) of a hit that takes a rival down on its own (top speed alone closes at ~7)... */
  spinSpeed: 12,
  /** ...and only while your boost is burning and you're at this share of boosted top speed */
  ramShare: 0.9,
  /** a hit is from the side when this much of it (0 behind, 1 square on) points across your kart */
  sideShare: 0.5,
  /** a side hit closing at least this fast sideways (m/s) sends the rival sliding... */
  shoveMin: 4,
  /** ...away from you at this many times that speed, at most `shoveMax` m/s */
  shoveGain: 1.4,
  shoveMax: 15,
  /** seconds it slides before its tyres grip again: a hard one crosses half the road */
  shoveSlide: 1.2,
  /** bounce off you in a softer hit: next to none, so it stays on your bumper to be ground along */
  grindBounce: 0.05,
  /** ...and each step touching you it takes on this share of the speed difference, so you don't just slide past it */
  grindGrip: 0.5,
  /** seconds a rival pushed along slides loose after you last touched it, before its tyres grip again */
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
  /** a respawn lands at least this far ahead of you along the track, metres: beside its partner, or in the emptiest spot */
  respawnAhead: 130,
  /** ...and within this much further */
  respawnSpan: 130,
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

/** Where each pair drives across the 30 m road (its middle, metres right of the centre), cycled so the next pair is never in line. */
const PAIR_LANES = [0, 6, -6, 3, -8, 8, -3];
/** Half the gap between the two karts of a pair, metres: room for you to thread, or to take both. */
const PAIR_HALF = 2.3;

const NAMES = [
  'Pip', 'Rosa', 'Bolt', 'Moss', 'Juno', 'Tank', 'Fizz', 'Ziggy',
  'Dot', 'Rex', 'Nova', 'Gus', 'Kiki', 'Mabel', 'Turbo', 'Wren',
  'Ozzy', 'Pearl', 'Chip', 'Lulu', 'Bruno', 'Indi', 'Spud', 'Vera',
  'Ace', 'Fern', 'Hugo', 'Tilly', 'Max', 'Sunny', 'Biff',
];

/**
 * A touch slower than Quick race's Medium, so you can catch them: they take
 * no boost boxes in a Rampage (those are your ammo). Pairs differ only a
 * little, so they stay spread round the lap and no stretch of road empties.
 */
const SPEEDS = [0.825, 0.82, 0.83, 0.825, 0.815];

/** The CPU karts of a run; colours and names don't touch the sim. Racer 1 is your own partner on the grid. */
export function rampageRivals(colors: number[]): RacerSpec[] {
  return Array.from({ length: RAMPAGE.rivals }, (_, i) => {
    const racer = i + 1;
    const pair = Math.floor(racer / RAMPAGE.pack);
    return {
      name: NAMES[i % NAMES.length]!,
      color: colors[i % colors.length]!,
      ai: {
        speed: SPEEDS[pair % SPEEDS.length]!,
        pace: 0.93,
        rocketStart: 0,
        itemSkill: 0,
        wander: 0.6,
        cornerCut: 0.3,
        lateralBias: PAIR_LANES[pair % PAIR_LANES.length]! + (racer % 2 ? PAIR_HALF : -PAIR_HALF),
        drift: true,
        driftBelowRadius: 60,
      },
    };
  });
}
