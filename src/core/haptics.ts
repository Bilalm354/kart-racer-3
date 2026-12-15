export type HapticStartGrade = 'perfect' | 'good' | 'early';

/**
 * Lightweight Android vibration feedback via navigator.vibrate. Disabled on
 * desktop and whenever Reduce Motion is active.
 */
export class Haptics {
  enabled: boolean;
  private lastBump = -Infinity;

  constructor(
    enabled = false,
    private readonly vibrateFn?: (pattern: number | number[]) => boolean,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.enabled = enabled;
  }

  private pulse(pattern: number | number[]) {
    if (!this.enabled) return;
    try {
      if (this.vibrateFn) this.vibrateFn(pattern);
      else globalThis.navigator?.vibrate?.(pattern);
    } catch {
      // ignore if blocked before gesture
    }
  }

  driftLevel(level: 1 | 2 | 3) {
    this.pulse(level === 3 ? 28 : level === 2 ? 18 : 12);
  }

  boost(level: 1 | 2 | 3) {
    this.pulse(level === 3 ? [25, 20, 45] : level === 2 ? [20, 20, 30] : 25);
  }

  pickup() {
    this.pulse(15);
  }

  bump(impact: number) {
    if (!this.enabled || impact <= 6) return;
    const t = this.now();
    if (t - this.lastBump < 45) return;
    this.lastBump = t;
    this.pulse(Math.min(50, Math.round(12 + impact * 1.4)));
  }

  start(grade: HapticStartGrade) {
    this.pulse(grade === 'early' ? [35, 35, 35] : grade === 'perfect' ? [20, 20, 35] : 22);
  }
}
