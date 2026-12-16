/**
 * Records a whole run (every lap, from GO to the line) as a list of poses so
 * it can be replayed as a translucent "ghost" to race against. Samples every
 * few simulation steps and interpolates on playback, which keeps a saved run
 * to some tens of KB.
 */
import { atan2, cos, sin } from '../core/detMath.js';
export interface GhostPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  drift: number;
}

/** A recorded run (the name is older than whole-run ghosts). */
export interface GhostLap {
  /** the run's total */
  lapMs: number;
  /** each lap's time, for splits against this run (older ghosts have none) */
  laps?: number[];
  /** seconds between samples */
  interval: number;
  /** flattened [x, y, z, yaw, drift, ...], rounded */
  data: number[];
}

const FIELDS = 5;

export class GhostRecorder {
  private data: number[] = [];
  private elapsed = 0;
  constructor(readonly interval = 1 / 20) {}

  reset() {
    this.data = [];
    this.elapsed = 0;
  }

  /** call every simulation step with the time since GO */
  record(raceTime: number, p: GhostPose) {
    if (raceTime + 1e-9 < this.elapsed) return;
    this.elapsed += this.interval;
    const r = (v: number, k = 100) => Math.round(v * k) / k;
    this.data.push(r(p.x), r(p.y), r(p.z), r(p.yaw, 1000), p.drift);
  }

  finish(totalMs: number, laps?: number[]): GhostLap {
    return { lapMs: totalMs, ...(laps ? { laps: [...laps] } : {}), interval: this.interval, data: this.data };
  }
}

export function samplesIn(g: GhostLap): number {
  return Math.floor(g.data.length / FIELDS);
}

/** Pose at `t` seconds into the run (holds the last pose after the end). */
export function ghostPoseAt(g: GhostLap, t: number, out: GhostPose): GhostPose {
  const n = samplesIn(g);
  if (n === 0) return out;
  const f = Math.max(0, t / g.interval);
  const i0 = Math.min(n - 1, Math.floor(f));
  const i1 = Math.min(n - 1, i0 + 1);
  const a = (f - Math.floor(f)) * (i1 > i0 ? 1 : 0);
  const d = g.data;
  const at = (i: number, k: number) => d[i * FIELDS + k]!;
  out.x = at(i0, 0) + (at(i1, 0) - at(i0, 0)) * a;
  out.y = at(i0, 1) + (at(i1, 1) - at(i0, 1)) * a;
  out.z = at(i0, 2) + (at(i1, 2) - at(i0, 2)) * a;
  let dy = at(i1, 3) - at(i0, 3);
  dy = atan2(sin(dy), cos(dy));
  out.yaw = at(i0, 3) + dy * a;
  out.drift = at(i0, 4);
  return out;
}

/** The run's time at the end of each lap (ms), or null for an old ghost without laps. */
export function ghostSplits(g: GhostLap | null): number[] | null {
  if (!g?.laps?.length) return null;
  let t = 0;
  return g.laps.map((l) => (t += l));
}
