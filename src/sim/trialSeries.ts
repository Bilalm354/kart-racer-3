/**
 * Time Trial "All tracks": every track back to back, one total time. Each
 * track is a normal Time Trial (its PB and ghost still count); the clock
 * stops between tracks, and a restart starts the whole run again.
 */
export interface SeriesRun {
  trackId: string;
  lapTimes: number[];
  totalMs: number;
  replay?: unknown;
}

export class TrialSeries {
  readonly trackIds: readonly string[];
  index = 0;
  readonly runs: SeriesRun[] = [];

  constructor(trackIds: readonly string[]) {
    if (!trackIds.length) throw new Error('All tracks needs a track');
    this.trackIds = trackIds;
  }

  get trackId(): string {
    return this.trackIds[this.index]!;
  }

  get isLast(): boolean {
    return this.index === this.trackIds.length - 1;
  }

  /** every track has a finished run */
  get done(): boolean {
    return this.runs.length === this.trackIds.length;
  }

  get totalMs(): number {
    return this.runs.reduce((a, r) => a + r.totalMs, 0);
  }

  /** The current track's finished run (once per track). */
  record(run: Omit<SeriesRun, 'totalMs'>) {
    if (run.trackId !== this.trackId || this.runs.length !== this.index) return;
    this.runs.push({ ...run, totalMs: run.lapTimes.reduce((a, l) => a + l, 0) });
  }

  /** On to the next track; false when the run is over (or this track isn't finished). */
  next(): boolean {
    if (this.isLast || this.runs.length !== this.index + 1) return false;
    this.index++;
    return true;
  }
}
