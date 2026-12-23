import { RAMPAGE, type TakedownKind } from '../sim/rampage';

/**
 * Rampage's look, pure so tests can check it: how a wreck flies and tumbles, the callout words and the clock. Nothing here touches the sim.
 */
export const RAMPAGE_VIEW = {
  /** seconds the wreck spends in the air, flipping */
  flip: 1.5,
  /** how high it flies, metres: CPU karts are light */
  hop: 9,
  /** a respawned kart blinks this long, seconds */
  blink: 0.9,
} as const;

export interface Tumble {
  /** lift off the ground, metres */
  y: number;
  /** roll about the kart's length and pitch about its width, radians */
  roll: number;
  pitch: number;
  /** extra spin about the vertical, radians */
  yaw: number;
}

const FLAT: Tumble = { y: 0, roll: 0, pitch: 0, yaw: 0 };

/**
 * A wrecked kart, from the seconds of wreck it has left (RAMPAGE.respawn → 0):
 * launched high with two and a quarter barrel rolls and a full spin, then it lies on its side,
 * rocking to a stop, until it respawns. `side` (±1) picks which way it rolls.
 */
export function tumble(wreckLeft: number, side: number): Tumble {
  if (wreckLeft <= 0) return FLAT;
  const t = RAMPAGE.respawn - wreckLeft;
  const f = RAMPAGE_VIEW.flip;
  if (t < f) {
    const u = t / f;
    // ease out: quick off the ground, slower over the top
    const e = 1 - (1 - u) * (1 - u);
    // a quick launch and a slower fall: the peak comes at 40% of the flight
    const arc = u < 0.4 ? 1 - ((0.4 - u) / 0.4) ** 2 : 1 - ((u - 0.4) / 0.6) ** 2;
    return { y: RAMPAGE_VIEW.hop * arc, roll: side * e * Math.PI * 4.5, pitch: Math.sin(Math.PI * u) * 0.6, yaw: side * e * Math.PI * 2 };
  }
  // on its side (a quarter past the full roll), rocking less and less
  const s = t - f;
  const rock = Math.exp(-s * 4) * Math.sin(s * 18) * 0.25;
  return { y: 0.35, roll: side * (Math.PI * 4.5 + rock), pitch: 0, yaw: side * Math.PI * 2 };
}

/** Streaks with their own callout; every other one from 5 up reads "7 IN A ROW!". */
const STREAKS: Readonly<Record<number, string>> = {
  2: 'DOUBLE TAKEDOWN!',
  3: 'TRIPLE TAKEDOWN!',
  4: 'QUAD TAKEDOWN!',
  5: 'WRECKING SPREE!',
  8: 'UNSTOPPABLE!',
  10: 'TOTAL CARNAGE!',
  15: 'SCRAP MACHINE!',
  20: 'SCRAPYARD LEGEND!',
};

/**
 * The callout for a takedown. `streak` counts takedowns since the chain last dropped: unlike the
 * chain level, which stops at x3, it keeps climbing. From 2 up it wins over how the hit happened.
 */
export function takedownText(streak: number, how: TakedownKind): string {
  if (streak >= 2) return STREAKS[streak] ?? `${streak} IN A ROW!`;
  return how === 'wall' ? 'WALL TAKEDOWN!' : 'TAKEDOWN!';
}

/** "1:05", "0:30", then tenths under 10 s ("9.4"): seconds left, rounded up so zero shows only at the end. */
export function clockText(seconds: number): string {
  const tenths = Math.max(0, Math.ceil(seconds * 10 - 1e-6));
  if (tenths < 100) return `${Math.floor(tenths / 10)}.${tenths % 10}`;
  const left = Math.ceil(tenths / 10);
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** What a takedown (or a quick burst of them) put on the clock: "+2 SEC", "+0.5 SEC" ('' for nothing, in overtime). */
export function bonusText(seconds: number): string {
  return seconds > 0 ? `+${Math.round(seconds * 10) / 10} SEC` : '';
}

/** Takedowns closer together than this share one "+N SEC" with their total. */
export const BONUS_MERGE = 0.7;

/** How full the bar under the clock is, 0..1: a full clock is what a run starts with, or in overtime a whole chain window. */
export function clockFill(left: number, overtime: boolean): number {
  return Math.min(1, Math.max(0, left / (overtime ? RAMPAGE.chainWindow : RAMPAGE.seconds)));
}

/** The Rampage step's rules line: "30 s · wrecks add time · last 10 s count double". */
export function rampageFacts(): string {
  return `${RAMPAGE.seconds} s · wrecks add time · last ${RAMPAGE.frenzyAt} s count double`;
}

export type Medal = 'bronze' | 'silver' | 'gold';
/** Points for each medal: a first run can get bronze, gold takes practice (scripts/rampage-lab.ts: casual, good, hunt). */
export const MEDALS: readonly { medal: Medal; points: number }[] = [
  { medal: 'bronze', points: 10 },
  { medal: 'silver', points: 40 },
  { medal: 'gold', points: 100 },
];

/** The medal a score earns (null under bronze), and the next one up with the points still missing (null after gold). */
export function medalFor(score: number): { medal: Medal | null; next: { medal: Medal; need: number } | null } {
  const won = MEDALS.filter((m) => score >= m.points).at(-1);
  const next = MEDALS.find((m) => score < m.points);
  return { medal: won?.medal ?? null, next: next ? { medal: next.medal, need: next.points - score } : null };
}

/** A score to chase during a run: your best (`name` null) or someone on the board. */
export interface Target {
  name: string | null;
  score: number;
}

/** The next score to beat: your own best first, then the next one up the board; null once there's nobody left. */
export function nextTarget(score: number, best: number | null, board: readonly { name: string; score: number }[]): Target | null {
  if (best !== null && score <= best) return { name: null, score: best };
  let next: Target | null = null;
  for (const r of board) if (r.score >= score && (!next || r.score < next.score)) next = r;
  return next;
}

/** "31 points", "1 point", or "no run yet". */
export function pointsText(best: number | null): string {
  return best === null ? 'no run yet' : `${best} point${best === 1 ? '' : 's'}`;
}

/** The first-run tip over the kart, for the first seconds after GO. */
export const RAMPAGE_TIP = { text: 'Wreck karts for more time', seconds: 5 } as const;

/**
 * A takedown's points pop: "+N" rises from where the hit was on screen, then flies into POINTS.
 * Times in seconds; the HUD holds the points back until they land, so the score goes up once.
 */
export const POINTS_POP = {
  /** rising and growing where the hit was */
  rise: 0.45,
  /** flying into POINTS */
  fly: 0.4,
  /** how far it rises, CSS px */
  lift: 90,
} as const;

export interface PointsPop {
  points: number;
  /** chain level of the last takedown in it, for its colour */
  chain: number;
  /** seconds since it appeared */
  t: number;
  /** where it appeared, CSS px */
  x: number;
  y: number;
}

/** When it lands in POINTS, seconds. */
export const popLands = POINTS_POP.rise + POINTS_POP.fly;

/**
 * A takedown's pop: one still rising takes the new points too (one "+3" for a quick double, not "+1" and "+2"), else a new one at (x, y).
 */
export function addPop(pops: PointsPop[], points: number, chain: number, x: number, y: number): PointsPop {
  const open = pops.find((p) => p.t < POINTS_POP.rise);
  if (open) {
    open.points += points;
    open.chain = Math.max(open.chain, chain);
    open.t = Math.min(open.t, 0.1);
    return open;
  }
  const p = { points, chain, t: 0, x, y };
  pops.push(p);
  return p;
}

/** Points still on their way to POINTS. */
export function pendingPoints(pops: readonly PointsPop[]): number {
  return pops.reduce((n, p) => n + (p.t < popLands ? p.points : 0), 0);
}

/** Where a pop is drawn (CSS px) and how big, `target` being the middle of POINTS. */
export function popFrame(p: PointsPop, target: { x: number; y: number } | null): { x: number; y: number; scale: number; visible: boolean } {
  const fly = Math.min(1, Math.max(0, (p.t - POINTS_POP.rise) / POINTS_POP.fly));
  let x = p.x;
  let y = p.y - Math.min(p.t, POINTS_POP.rise) / POINTS_POP.rise * POINTS_POP.lift;
  if (target && fly > 0) {
    const e = fly * fly;
    x += (target.x - x) * e;
    y += (target.y - y) * e;
  }
  const grow = 0.15;
  const scale = p.t < grow ? 0.4 + (p.t / grow) * 1.4 : 1.8 - fly * 1.2;
  return { x, y, scale, visible: fly < 1 };
}

/** The pop's colour: yellow, then the chain pill's pink and purple. */
export const popColor = (chain: number): string => (chain >= 3 ? '#b57bff' : chain === 2 ? '#ff5fa8' : '#ffd23f');
