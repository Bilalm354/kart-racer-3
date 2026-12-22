import type { RacerSpec } from './raceSim.js';

/**
 * Rampage (docs/rampage-plan.md): 30 s on the clock at the Scrapyard, and
 * every takedown buys more, less and less each time. From 10 s left points
 * count double to the end; at 0 a live chain plays on (overtime).
 * Ram a CPU kart at full boost speed and it wrecks at once; any slower and you
 * need a wall: a side hit sends it sliding across the road, one from behind
 * sticks to your bumper to be ground along. It then respawns ahead of you. Pure
 * and bit-exact like the rest of the sim: RaceSim runs these rules when its `rampage` option is on, and the API
 * re-runs a replay to check a score.
 */
export const RAMPAGE = {
  /** on the clock at GO, seconds */
  seconds: 30,
  /** seconds a takedown adds to the clock: the first `upTo` takedowns of the run each earn `add`, the last row the rest */
  timeBonus: [
    { upTo: 5, add: 2 },
    { upTo: 15, add: 1 },
    { upTo: 25, add: 0.5 },
    { upTo: Infinity, add: 0.2 },
  ],
  /** no run goes past this, overtime included (it also bounds what re-running one costs the server) */
  maxSeconds: 100,
  /** with this much left on the clock points start to count `frenzyPoints` times, to the end of the run */
  frenzyAt: 10,
  frenzyPoints: 2,
  /** overtime: each takedown leaves this much less time for the next one, seconds */
  overtimeShrink: 0.3,
  /** countdown before GO, seconds: short, so another go starts fast */
  countdown: 2,
  /** the CPU karts drive this much faster per second of the run, at most `trafficMax` more */
  trafficGain: 0.002,
  trafficMax: 0.12,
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
  chainWindow: 3,
  maxChain: 3,
} as const;

export type TakedownKind = 'wall' | 'spin';

/** The run's score and chain, kept by RaceSim. */
export interface RampageState {
  /** points: each takedown scores its chain level, doubled in the frenzy */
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
  /** steps the takedowns have added to the clock */
  added: number;
  /** the last seconds: points count double, to the end even if the clock climbs back */
  frenzy: boolean;
  /** the clock ran out with the chain alive: it goes on until the chain drops */
  overtime: boolean;
  /** seconds the current chain gives you for the next takedown (shrinks in overtime) */
  window: number;
  ended: boolean;
}

export function newRampage(): RampageState {
  return { score: 0, takedowns: 0, chain: 0, bestChain: 0, lastAt: -1e9, steps: 0, added: 0, frenzy: false, overtime: false, window: RAMPAGE.chainWindow, ended: false };
}

/** Chain level for a takedown at `time`. */
export function nextChain(st: RampageState, time: number): number {
  return time - st.lastAt <= st.window ? Math.min(RAMPAGE.maxChain, st.chain + 1) : 1;
}

/** Steps left on the clock at this step length (0 in overtime). */
export function stepsLeft(st: RampageState, dt: number): number {
  return Math.max(0, Math.round(RAMPAGE.seconds / dt) + st.added - st.steps);
}

/** Seconds the run's `n`th takedown (from 1) adds to the clock. */
export function timeBonus(n: number): number {
  return RAMPAGE.timeBonus.find((b) => n <= b.upTo)!.add;
}

/** How much faster the CPU karts drive by now. */
export function trafficSpeed(st: RampageState, dt: number): number {
  return 1 + Math.min(RAMPAGE.trafficMax, st.steps * dt * RAMPAGE.trafficGain);
}

/** Seconds left in which another takedown would chain (0 when it can't). */
export function chainLeft(st: RampageState, now: number): number {
  return st.chain < 1 ? 0 : Math.max(0, st.window - (now - st.lastAt));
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
