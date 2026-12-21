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

/** The callout for a takedown: the chain level wins over how it happened. */
export function takedownText(chain: number, how: TakedownKind): string {
  if (chain >= 3) return 'TRIPLE TAKEDOWN!';
  if (chain === 2) return 'DOUBLE TAKEDOWN!';
  return how === 'wall' ? 'WALL TAKEDOWN!' : 'TAKEDOWN!';
}

/** "1:30", "0:47", "0:09": time left from steps run, rounded up so 0:00 shows only at the end. */
export function clockText(stepsRun: number, totalSteps: number, dt: number): string {
  const left = Math.max(0, Math.ceil((totalSteps - stepsRun) * dt - 1e-9));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** Seconds left in which another takedown would chain (0 when it can't). */
export function chainLeft(chain: number, lastAt: number, now: number): number {
  if (chain < 1) return 0;
  return Math.max(0, RAMPAGE.chainWindow - (now - lastAt));
}

/** The Rampage step's facts line: "Scrapyard · 2436 m · 127 CPU karts to wreck". */
export function rampageFacts(name: string, length: number): string {
  return `${name} · ${Math.round(length)} m · ${RAMPAGE.rivals} CPU karts to wreck`;
}

/** "31 points", "1 point", or "no run yet". */
export function pointsText(best: number | null): string {
  return best === null ? 'no run yet' : `${best} point${best === 1 ? '' : 's'}`;
}

/** The first-run tip over the kart, for the first seconds after GO. */
export const RAMPAGE_TIP = { text: 'Ram karts into the walls', seconds: 5 } as const;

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
export function addPop(pops: PointsPop[], chain: number, x: number, y: number): PointsPop {
  const open = pops.find((p) => p.t < POINTS_POP.rise);
  if (open) {
    open.points += chain;
    open.chain = Math.max(open.chain, chain);
    open.t = Math.min(open.t, 0.1);
    return open;
  }
  const p = { points: chain, chain, t: 0, x, y };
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
