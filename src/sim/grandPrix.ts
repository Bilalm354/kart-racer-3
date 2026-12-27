/** Points per finishing place in a Grand Prix race (8 karts). */
const GP_POINTS = [15, 12, 10, 8, 6, 4, 2, 1] as const;

export interface GpRow {
  key: string;
  points: number;
  /** points this race would add (0 once committed) */
  gained: number;
}

/**
 * A Grand Prix: a cup's tracks in order, points for each finish. Racers are
 * keyed by a stable id ('you' or a rival's name). A race's order can be
 * previewed while rivals still finish, then committed once.
 */
export class GrandPrix {
  readonly trackIds: readonly string[];
  index = 0;
  private totals = new Map<string, number>();
  private pending: string[] | null = null;

  /** `cup`: which cup (track/cups.ts) this is, for its name and trophy */
  constructor(trackIds: readonly string[], readonly cup = 'classic') {
    if (!trackIds.length) throw new Error('Grand Prix needs a track');
    this.trackIds = trackIds;
  }

  get trackId(): string {
    return this.trackIds[this.index]!;
  }

  get isLast(): boolean {
    return this.index === this.trackIds.length - 1;
  }

  /** Finishing order of the current race, first to last; replaces any earlier preview. */
  setResult(order: string[]) {
    this.pending = order;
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
      return { key, points: (this.totals.get(key) ?? 0) + gained, gained };
    });
    return rows.sort((a, b) => b.points - a.points || latest(a.key) - latest(b.key));
  }

  /** Bank the pending race and move to the next track. Returns false after the last one. */
  next(): boolean {
    if (this.pending) {
      this.pending.forEach((k, i) => this.totals.set(k, (this.totals.get(k) ?? 0) + GrandPrix.pointsFor(i + 1)));
      this.pending = null;
    }
    if (this.isLast) return false;
    this.index++;
    return true;
  }
}
