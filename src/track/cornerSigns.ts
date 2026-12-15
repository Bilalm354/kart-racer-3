import { atan2, hypot } from '../core/detMath.js';
import type { TrackPath } from './trackPath.js';

export interface CornerSign {
  x: number;
  z: number;
  yaw: number;
  /** 1 = left turn, -1 = right turn */
  turnDir: -1 | 1;
  lateral: number;
  s: number;
}

const MIN_CURVATURE = 1 / 28;
const MIN_CORNER_ANGLE = 0.95; // ~55 deg: skip gentle sweepers and chicanes

/**
 * Place reflective chevron signs along the outside barrier of tight corners
 * and hairpins so first-time players read sharp bends early. Visual-only.
 */
export function computeCornerSigns(path: TrackPath): CornerSign[] {
  const n = path.samples.length;
  if (n === 0) return [];
  const ds = path.length / n;
  const def = path.def;
  const half = def.width / 2;
  const clearMin = half + def.verge + 0.5;
  const signLat = half + def.verge + 1.15;
  const startS = def.startAt * path.length;

  interface Run {
    dir: -1 | 1;
    indices: number[];
  }
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (let i = 0; i < n; i++) {
    const c = path.samples[i]!.curvature;
    const dir: -1 | 0 | 1 = Math.abs(c) > MIN_CURVATURE ? (c > 0 ? 1 : -1) : 0;
    if (dir === 0) {
      if (cur) {
        runs.push(cur);
        cur = null;
      }
    } else if (cur && cur.dir === dir) {
      cur.indices.push(i);
    } else {
      if (cur) runs.push(cur);
      cur = { dir, indices: [i] };
    }
  }
  if (cur) runs.push(cur);

  // Merge a corner that wraps across sample n-1 -> 0 with the same turn direction.
  if (runs.length >= 2) {
    const first = runs[0]!;
    const last = runs[runs.length - 1]!;
    if (first.indices[0] === 0 && last.indices[last.indices.length - 1] === n - 1 && first.dir === last.dir) {
      first.indices = [...last.indices, ...first.indices];
      runs.pop();
    }
  }

  const signs: CornerSign[] = [];
  const nearStart = (s: number) => {
    const d = Math.abs(path.wrap(s) - path.wrap(startS));
    return Math.min(d, path.length - d) < 8;
  };

  for (const run of runs) {
    const angle = run.indices.reduce((sum, idx) => sum + Math.abs(path.samples[idx]!.curvature) * ds, 0);
    if (angle < MIN_CORNER_ANGLE) continue;

    const firstS = path.samples[run.indices[0]!]!.s;
    const span = run.indices.length * ds;
    const beginS = firstS - 10;
    const totalLen = 10 + span * 0.85;
    const count = Math.min(5, Math.max(3, Math.round(totalLen / 14)));
    const lateral = run.dir * signLat;

    for (let k = 0; k < count; k++) {
      const s = path.wrap(beginS + (totalLen * k) / Math.max(1, count - 1));
      if (nearStart(s)) continue;
      const f = path.frameAt(s);
      const x = f.x + f.rx * lateral;
      const z = f.z + f.rz * lateral;
      // Skip if this sign would intrude into another part of the track (e.g. switchbacks).
      const proj = path.project(x, z);
      if (Math.abs(proj.lateral) < clearMin) continue;
      if (signs.some((o) => hypot(o.x - x, o.z - z) < 5.5)) continue;
      const yaw = atan2(f.tx, f.tz) + Math.PI;
      signs.push({ x, z, yaw, turnDir: run.dir, lateral, s });
    }
  }

  return signs;
}
