import { atan2, hypot } from '../core/detMath.js';
import type { TrackPath } from './trackPath.js';

export interface WallSegment {
  x: number;
  z: number;
  yaw: number;
  length: number;
}

/**
 * Barrier centrelines either side of the road, as short straight segments.
 * Pure, so tests can check them without three.js.
 *
 * Each barrier sits `verge` metres beyond the road edge. On the inside of a
 * tight bend that offset would fold back on itself (an offset curve flips
 * once the offset passes the bend's radius), so there the barrier is pulled in
 * to stay outside the bend's centre, but never onto the road.
 */
export function computeWalls(path: TrackPath, stride = 2): WallSegment[] {
  const def = path.def;
  const half = def.width / 2;
  const wallOffset = half + def.verge;
  const n = path.samples.length;
  const walls: WallSegment[] = [];
  // an open infield keeps only the barrier on the outside of the loop (right of travel when it turns left)
  const turn = path.samples.reduce((a, p) => a + p.curvature, 0);
  const sides = def.openInfield ? [turn > 0 ? 1 : -1] : [-1, 1];
  for (const side of sides) {
    const pts: { x: number; z: number }[] = [];
    for (let i = 0; i < n; i += stride) {
      const p = path.samples[i]!;
      const bendsTowardThisSide = p.curvature * side < 0; // left bend (+) has its centre on the left (-)
      const radius = 1 / Math.max(1e-6, Math.abs(p.curvature));
      const offset = bendsTowardThisSide ? Math.max(half + 1, Math.min(wallOffset, radius * 0.85)) : wallOffset;
      pts.push({ x: p.x + -p.tz * offset * side, z: p.z + p.tx * offset * side });
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const length = hypot(b.x - a.x, b.z - a.z);
      if (length < 0.05) continue;
      walls.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, yaw: atan2(b.x - a.x, b.z - a.z), length });
    }
  }
  if (def.extraWalls) walls.push(...def.extraWalls);
  return walls;
}
