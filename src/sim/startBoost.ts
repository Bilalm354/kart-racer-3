/**
 * Rocket start: press accelerate (or tap, on a phone) just as the lights go
 * GO for a boost. Press too early and the engine bogs down for a moment.
 *
 * Only the first press of the countdown counts, so mashing doesn't work.
 * Times are in seconds relative to GO (negative = before).
 */
export const START_BOOST = {
  /** presses earlier than this are a jumped start */
  earliest: -0.5,
  /** presses after GO still count for this long */
  latest: 0.2,
  /** within this of GO (either side) is a perfect start */
  perfect: 0.13,
  perfectBoost: 1.1,
  goodBoost: 0.6,
  stall: 0.75,
} as const;

export type StartGrade = 'perfect' | 'good' | 'early' | 'none';

export interface StartResult {
  grade: StartGrade;
  /** boost seconds to give (0 for none/early) */
  boost: number;
  /** seconds the engine is stalled (early only) */
  stall: number;
}

export function judgeStart(pressAt: number | null): StartResult {
  const B = START_BOOST;
  if (pressAt === null || pressAt > B.latest) return { grade: 'none', boost: 0, stall: 0 };
  if (pressAt < B.earliest) return { grade: 'early', boost: 0, stall: B.stall };
  if (Math.abs(pressAt) <= B.perfect) return { grade: 'perfect', boost: B.perfectBoost, stall: 0 };
  return { grade: 'good', boost: B.goodBoost, stall: 0 };
}

/**
 * Tracks one racer's start. Feed it presses with the time relative to GO;
 * `result(t)` returns the verdict once it is known (at GO for an early or
 * on-time press, at the first press after GO, or when the window closes),
 * and null before that or after it has been given once.
 */
export class StartTimer {
  private pressAt: number | null = null;
  private done = false;

  reset() {
    this.pressAt = null;
    this.done = false;
  }

  /** `t` = seconds relative to GO */
  press(t: number) {
    if (this.pressAt === null && !this.done) this.pressAt = t;
  }

  /** when they pressed, seconds relative to GO (null = not yet) */
  get pressedAt(): number | null {
    return this.pressAt;
  }

  get pressed(): boolean {
    return this.pressAt !== null;
  }

  /** Call every step with the time relative to GO. */
  result(t: number): StartResult | null {
    if (this.done || t < 0) return null;
    if (this.pressAt !== null || t > START_BOOST.latest) {
      this.done = true;
      return judgeStart(this.pressAt);
    }
    return null;
  }
}
