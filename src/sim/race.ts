import { crossedForward } from '../track/trackPath.js';

export type RacePhase = 'countdown' | 'racing' | 'finished';

export type RaceEvent =
  | { type: 'countdown'; value: number }
  | { type: 'go' }
  | { type: 'checkpoint'; index: number }
  | { type: 'lap'; lap: number; lapMs: number; best: boolean }
  | { type: 'finish'; totalMs: number; lapTimes: number[] };

export interface RaceConfig {
  laps: number;
  trackLength: number;
  /** distance of the start/finish line along the track */
  startS: number;
  checkpointCount: number;
  countdownSeconds: number;
}

/**
 * Lap and timing rules. The track is split into evenly spaced checkpoints and
 * a lap only counts once every one has been crossed in order, so cutting
 * across the grass or reversing over the line doesn't work.
 *
 * Time is counted in fixed simulation steps, not wall-clock time, so a
 * result doesn't depend on frame rate (and could be replayed or checked later).
 */
export class Race {
  readonly config: RaceConfig;
  phase: RacePhase = 'countdown';
  /** seconds left before GO */
  countdown: number;
  raceTime = 0;
  lap = 1;
  lapStart = 0;
  lapTimes: number[] = [];
  /** index of the checkpoint we need next; 0 is the start/finish line */
  nextCheckpoint = 1;
  readonly checkpointS: number[];
  private lastCountdownShown: number;

  constructor(config: RaceConfig) {
    this.config = config;
    this.countdown = config.countdownSeconds;
    this.lastCountdownShown = Math.ceil(config.countdownSeconds) + 1;
    const step = config.trackLength / config.checkpointCount;
    this.checkpointS = Array.from({ length: config.checkpointCount }, (_, i) =>
      (config.startS + i * step) % config.trackLength,
    );
  }

  get currentLapTime(): number {
    return this.phase === 'racing' ? this.raceTime - this.lapStart : 0;
  }

  get bestLap(): number | null {
    return this.lapTimes.length ? Math.min(...this.lapTimes) : null;
  }

  /** Fraction of the whole race completed, 0..1, for progress UI. */
  progress(currentS: number): number {
    const L = this.config.trackLength;
    const intoLap = (((currentS - this.config.startS) % L) + L) % L;
    const done = (this.lap - 1 + intoLap / L) / this.config.laps;
    return Math.min(1, Math.max(0, done));
  }

  update(dt: number, prevS: number, curS: number): RaceEvent[] {
    const events: RaceEvent[] = [];
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const shown = Math.ceil(this.countdown);
      if (shown !== this.lastCountdownShown && shown > 0) {
        this.lastCountdownShown = shown;
        events.push({ type: 'countdown', value: shown });
      }
      if (this.countdown <= 0) {
        this.phase = 'racing';
        this.raceTime = 0;
        this.lapStart = 0;
        events.push({ type: 'go' });
      }
      return events;
    }
    if (this.phase !== 'racing') return events;

    this.raceTime += dt;
    const target = this.checkpointS[this.nextCheckpoint]!;
    if (crossedForward(prevS, curS, target, this.config.trackLength)) {
      if (this.nextCheckpoint === 0) {
        const lapMs = Math.round((this.raceTime - this.lapStart) * 1000);
        const best = this.lapTimes.length === 0 || lapMs < Math.min(...this.lapTimes);
        this.lapTimes.push(lapMs);
        events.push({ type: 'lap', lap: this.lap, lapMs, best });
        if (this.lap >= this.config.laps) {
          this.phase = 'finished';
          events.push({
            type: 'finish',
            totalMs: this.lapTimes.reduce((a, b) => a + b, 0),
            lapTimes: [...this.lapTimes],
          });
          return events;
        }
        this.lap += 1;
        this.lapStart = this.raceTime;
      } else {
        events.push({ type: 'checkpoint', index: this.nextCheckpoint });
      }
      this.nextCheckpoint = (this.nextCheckpoint + 1) % this.config.checkpointCount;
    }
    return events;
  }
}
