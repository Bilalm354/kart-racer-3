import { hypot } from '../core/detMath.js';
import type { TrackPath } from './trackPath.js';

export interface RacingLine {
  /** metres right of the centerline at each path sample */
  lateral: Float32Array;
  /** |curvature| (1/m) of the line itself at each sample */
  curvature: Float32Array;
}

const cache = new WeakMap<TrackPath, RacingLine>();

/**
 * A smooth, fast line round the track: the centreline is pulled taut like an
 * elastic band (each point moves toward the midpoint of its neighbours) while
 * staying `margin` metres inside the road edges. That gives the classic
 * outside-inside-outside line through corners, and a much wider radius
 * through hairpins than the centreline.
 */
export function racingLine(path: TrackPath, margin = 3): RacingLine {
  const hit = cache.get(path);
  if (hit) return hit;
  const s = path.samples;
  const n = s.length;
  const limit = path.def.width / 2 - margin;
  const lat = new Float32Array(n);
  const px = (i: number) => s[i]!.x - s[i]!.tz * lat[i]!;
  const pz = (i: number) => s[i]!.z + s[i]!.tx * lat[i]!;
  for (const k of [16, 8, 4, 2]) {
    for (let iter = 0; iter < 160; iter++) {
      for (let i = 0; i < n; i++) {
        const a = (i - k + n) % n;
        const b = (i + k) % n;
        const mx = (px(a) + px(b)) / 2;
        const mz = (pz(a) + pz(b)) / 2;
        // move along this sample's right vector toward the midpoint
        const d = (mx - px(i)) * -s[i]!.tz + (mz - pz(i)) * s[i]!.tx;
        lat[i] = Math.max(-limit, Math.min(limit, lat[i]! + d * 0.5));
      }
    }
  }
  const curvature = new Float32Array(n);
  const k = 4;
  for (let i = 0; i < n; i++) {
    const a = (i - k + n) % n;
    const b = (i + k) % n;
    // circle through three points: curvature = 4 * area / (|ab| |bc| |ca|)
    const ax = px(a), az = pz(a), bx = px(i), bz = pz(i), cx = px(b), cz = pz(b);
    const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const d1 = hypot(bx - ax, bz - az);
    const d2 = hypot(cx - bx, cz - bz);
    const d3 = hypot(cx - ax, cz - az);
    curvature[i] = Math.abs((2 * cross) / Math.max(1e-6, d1 * d2 * d3));
  }
  const line = { lateral: lat, curvature };
  cache.set(path, line);
  return line;
}

/** Interpolated racing-line offset at distance `s`. */
export function lineLateralAt(path: TrackPath, line: RacingLine, s: number): number {
  const n = path.samples.length;
  const f = (path.wrap(s) / path.length) * n;
  const i0 = Math.floor(f) % n;
  const t = f - Math.floor(f);
  return line.lateral[i0]! * (1 - t) + line.lateral[(i0 + 1) % n]! * t;
}
