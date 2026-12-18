import { RAMPAGE, type TakedownKind } from '../sim/rampage';

/**
 * Rampage's look, pure so tests can check it: how long slow-mo lasts, how a
 * wreck tumbles, the callout words and the clock. Nothing here touches the sim.
 */
export const RAMPAGE_VIEW = {
  /** wall-clock seconds of slow-mo after a takedown */
  slowMo: 0.6,
  /** sim steps run at this share of the wall rate during it */
  slowRate: 0.3,
  /** seconds the wreck spends in the air, flipping */
  flip: 0.9,
  /** how high it hops, metres */
  hop: 2.2,
  /** a respawned kart blinks this long, seconds */
  blink: 0.9,
} as const;

/** How fast the sim runs this frame: slowed for a moment after a takedown, never with reduced motion. */
export function timeScale(slowLeft: number, reducedMotion: boolean): number {
  return slowLeft > 0 && !reducedMotion ? RAMPAGE_VIEW.slowRate : 1;
}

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
 * a hop with a full barrel roll and a half spin, then it lies on its side,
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
    return { y: RAMPAGE_VIEW.hop * Math.sin(Math.PI * u), roll: side * e * Math.PI * 2.5, pitch: Math.sin(Math.PI * u) * 0.35, yaw: side * e * Math.PI };
  }
  // on its side (a quarter past the full roll), rocking less and less
  const s = t - f;
  const rock = Math.exp(-s * 4) * Math.sin(s * 18) * 0.25;
  return { y: 0.35, roll: side * (Math.PI * 2.5 + rock), pitch: 0, yaw: side * Math.PI };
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

/** The Rampage step's facts line: "Scrapyard · 1090 m · 3 pinch points · 8 CPU karts to wreck". */
export function rampageFacts(name: string, length: number, pinches: number): string {
  return `${name} · ${Math.round(length)} m · ${pinches} pinch point${pinches === 1 ? '' : 's'} · ${RAMPAGE.rivals} CPU karts to wreck`;
}

/** "31 points", "1 point", or "no run yet". */
export function pointsText(best: number | null): string {
  return best === null ? 'no run yet' : `${best} point${best === 1 ? '' : 's'}`;
}

/** The first-run tip over the kart, for the first seconds after GO. */
export const RAMPAGE_TIP = { text: 'Ram karts into the walls', seconds: 5 } as const;
