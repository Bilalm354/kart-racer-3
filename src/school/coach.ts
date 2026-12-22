import type { Cue, DrillId } from './drills';

/** The coach's words (docs/rivals-school-plan.md, B): short, and naming the button or key in front of you. */

type Words = Record<Exclude<Cue, null>, string>;

const TOUCH: Words = {
  'drift-left': 'Hold DRIFT + steer left',
  'drift-right': 'Hold DRIFT + steer right',
  hold: 'Hold it',
  release: 'Let go!',
  x2: 'Tap BOOST twice, fast',
  x3: 'Tap BOOST 3 times, fast',
  'x3-wait': 'Save all three',
  boxes: 'Grab three boxes',
};

const KEYS: Words = {
  ...TOUCH,
  'drift-left': 'Hold Space + ←',
  'drift-right': 'Hold Space + →',
  x2: 'Press Shift twice, fast',
  x3: 'Press Shift 3 times, fast',
};

/** What the bubble says for a cue, or null for nothing. */
export function coachText(cue: Cue, drill: DrillId, touch: boolean): string | null {
  if (!cue) return null;
  if (cue === 'hold' && drill === 'big-charge') return 'Hold till purple';
  return (touch ? TOUCH : KEYS)[cue];
}

/** Rocket start: how far off GO that press was. `offset` in seconds, null = after the window, or no press. */
export function startText(offset: number | null): string {
  if (offset === null) return 'Too late';
  const s = Math.abs(offset);
  if (s < 0.005) return 'Right on GO!';
  return `${s.toFixed(2)} s ${offset < 0 ? 'early' : 'late'}`;
}

/** a lean smaller than this (s) isn't worth a tip */
const LEAN = 0.02;

/** Rocket start's result: every start in turn, then which way to adjust ('' when it evens out). */
export function startSummary(presses: readonly (number | null)[]): string[] {
  if (!presses.length) return [];
  // a missed start is later than any that counted
  const lean = presses.reduce((a: number, t) => a + (t ?? 0.5), 0) / presses.length;
  const each = presses.map((t, i) => `Start ${i + 1}: ${startText(t)}`);
  return lean > LEAN ? [...each, 'Press a touch earlier.'] : lean < -LEAN ? [...each, 'Press a touch later.'] : each;
}
