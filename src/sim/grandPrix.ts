/** Points per finishing place in a Grand Prix race (4 karts). */
export const GP_POINTS = [10, 7, 5, 3] as const;

export interface GpRow {
  key: string;
  points: number;
  /** points this race would add (0 once committed) */
  gained: number;
  /** race times added up so far, this race included; null while any race has no time (still racing) */
  totalMs: number | null;
}

/**
 * A Grand Prix: every track in order, points for each finish. Racers are
 * keyed by a stable id ('you' or a rival's name). A race's order can be
 * previewed while rivals still finish, then committed once.
 */
export class GrandPrix {
  readonly trackIds: readonly string[];
  index = 0;
  private totals = new Map<string, number>();
  private pending: string[] | null = null;
  private pendingTimes: Record<string, number | null> = {};
  /** each racer's time per race, by race index (null: didn't finish before the GP moved on) */
  private times = new Map<string, (number | null)[]>();

  constructor(trackIds: readonly string[]) {
    if (!trackIds.length) throw new Error('Grand Prix needs a track');
    this.trackIds = trackIds;
  }

  get trackId(): string {
    return this.trackIds[this.index]!;
  }

  get isLast(): boolean {
    return this.index === this.trackIds.length - 1;
  }

  /** Finishing order of the current race, first to last, with race times (null: still racing); replaces any earlier preview. */
  setResult(order: string[], times: Record<string, number | null> = {}) {
    this.pending = order;
    this.pendingTimes = times;
  }

  /** A racer's time for each race so far, this race included (null: no time). */
  racesOf(key: string): (number | null)[] {
    const out = (this.times.get(key) ?? []).slice(0, this.index);
    while (out.length < this.index) out.push(null);
    if (this.pending) out.push(this.pendingTimes[key] ?? null);
    return out;
  }

  /** Sum of a racer's race times so far; null while any is missing. */
  totalOf(key: string): number | null {
    const races = this.racesOf(key);
    if (!races.length || races.some((ms) => ms === null)) return null;
    return races.reduce<number>((a, b) => a + b!, 0);
  }

  static pointsFor(place: number): number {
    return GP_POINTS[place - 1] ?? 0;
  }

  /** Totals including the pending race, most points first (ties: better place in the latest race). */
  standings(): GpRow[] {
    const keys = new Set([...this.totals.keys(), ...(this.pending ?? [])]);
    const latest = (k: string) => {
      const i = this.pending?.indexOf(k) ?? -1;
      return i < 0 ? 99 : i;
    };
    const rows = [...keys].map((key) => {
      const p = latest(key);
      const gained = p === 99 ? 0 : GrandPrix.pointsFor(p + 1);
      return { key, points: (this.totals.get(key) ?? 0) + gained, gained, totalMs: this.totalOf(key) };
    });
    return rows.sort((a, b) => b.points - a.points || latest(a.key) - latest(b.key));
  }

  /** Bank the pending race and move to the next track. Returns false after the last one. */
  next(): boolean {
    if (this.pending) {
      this.pending.forEach((k, i) => {
        this.totals.set(k, (this.totals.get(k) ?? 0) + GrandPrix.pointsFor(i + 1));
        const t = this.times.get(k) ?? [];
        t[this.index] = this.pendingTimes[k] ?? null;
        this.times.set(k, t);
      });
      this.pending = null;
      this.pendingTimes = {};
    }
    if (this.isLast) return false;
    this.index++;
    return true;
  }
}
