import { CatmullRomCurve3, Vector3 } from 'three';
import type { TrackDef } from './tracks';

export interface PathSample {
  x: number;
  z: number;
  /** unit tangent (direction of travel) */
  tx: number;
  tz: number;
  /** distance along the track from the start line */
  s: number;
  /** signed curvature (1/radius), positive when the track bends left */
  curvature: number;
}

export interface Projection {
  /** distance along the track, 0..length */
  s: number;
  /** signed distance from the centerline, positive = right of travel */
  lateral: number;
  index: number;
}

/**
 * The racing line of a closed track, sampled at roughly even spacing. Every
 * "where am I on the track?" question goes through here: surface (road or
 * grass), lap progress, wrong-way detection and the autopilot.
 */
export class TrackPath {
  readonly samples: PathSample[];
  readonly length: number;
  readonly def: TrackDef;

  constructor(def: TrackDef, spacing = 1.5) {
    this.def = def;
    const curve = new CatmullRomCurve3(
      def.points.map(([x, z]) => new Vector3(x * (def.scale ?? 1), 0, z * (def.scale ?? 1))),
      true,
      'centripetal',
    );
    this.length = curve.getLength();
    const count = Math.max(64, Math.round(this.length / spacing));
    const pts = curve.getSpacedPoints(count).slice(0, count);
    const n = pts.length;
    const samples: PathSample[] = [];
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n]!;
      const cur = pts[i]!;
      const next = pts[(i + 1) % n]!;
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      samples.push({ x: cur.x, z: cur.z, tx, tz, s: (i / n) * this.length, curvature: 0 });
    }
    for (let i = 0; i < n; i++) {
      const a = samples[(i - 1 + n) % n]!;
      const b = samples[(i + 1) % n]!;
      // Heading change per metre. With +Z forward, "right" is -X, so turning
      // left rotates the tangent toward +X, which makes this cross product negative.
      const cross = a.tx * b.tz - a.tz * b.tx;
      const ds = (2 * this.length) / n;
      samples[i]!.curvature = -Math.asin(Math.max(-1, Math.min(1, cross))) / ds;
    }
    this.samples = samples;
  }

  /** Wrap any distance into 0..length. */
  wrap(s: number): number {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  /** Position, tangent and right vector at distance `s`. */
  frameAt(s: number): { x: number; z: number; tx: number; tz: number; rx: number; rz: number } {
    const n = this.samples.length;
    const f = (this.wrap(s) / this.length) * n;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    const t = f - Math.floor(f);
    const a = this.samples[i0]!;
    const b = this.samples[i1]!;
    let tx = a.tx + (b.tx - a.tx) * t;
    let tz = a.tz + (b.tz - a.tz) * t;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      tx,
      tz,
      // right of travel (see kartPhysics for the axis convention)
      rx: -tz,
      rz: tx,
    };
  }

  /** Heading (yaw) that faces along the track at `s`. */
  yawAt(s: number): number {
    const f = this.frameAt(s);
    return Math.atan2(f.tx, f.tz);
  }

  /**
   * Closest point on the centerline. Pass the previous index as `hint` to
   * search locally (fast, and never jumps to a nearby but different part of
   * the track).
   */
  project(x: number, z: number, hint?: number): Projection {
    const n = this.samples.length;
    let best = -1;
    let bestD = Infinity;
    const scan = (i: number) => {
      const p = this.samples[((i % n) + n) % n]!;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = ((i % n) + n) % n;
      }
    };
    if (hint !== undefined && hint >= 0) {
      const window = 60;
      for (let i = hint - window; i <= hint + window; i++) scan(i);
      // If we ended up far from the line (teleport/respawn), fall back to a full scan.
      if (bestD > 30 * 30) for (let i = 0; i < n; i++) scan(i);
    } else {
      for (let i = 0; i < n; i++) scan(i);
    }

    // Refine on the segment either side of the closest sample.
    const p = this.samples[best]!;
    const dx = x - p.x;
    const dz = z - p.z;
    const along = dx * p.tx + dz * p.tz;
    const lateral = dx * -p.tz + dz * p.tx;
    return { s: this.wrap(p.s + along), lateral, index: best };
  }
}

/**
 * Did moving from `prevS` to `curS` cross the mark at `markS` going forward?
 * Handles the wrap at the start line. Big jumps (respawns) never count.
 */
export function crossedForward(prevS: number, curS: number, markS: number, length: number): boolean {
  let delta = curS - prevS;
  if (delta > length / 2) delta -= length;
  if (delta < -length / 2) delta += length;
  if (delta <= 0 || delta > 40) return false;
  const toMark = (((markS - prevS) % length) + length) % length;
  return toMark > 0 && toMark <= delta;
}
