import { asin, atan2, cos, hypot, sin } from '../core/detMath.js';
import type { TrackDef, TrackPiece } from './tracks.js';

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
    const scale = def.scale ?? 1;
    const raw = def.layout ? layoutPoints(def.layout).points : (def.points ?? []);
    const curve = new CentripetalLoop(raw.map(([x, z]) => ({ x: x * scale, z: z * scale })));
    this.length = curve.length;
    const count = Math.max(64, Math.round(this.length / spacing));
    const pts = curve.spacedPoints(count);
    const n = pts.length;
    const samples: PathSample[] = [];
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n]!;
      const cur = pts[i]!;
      const next = pts[(i + 1) % n]!;
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = hypot(tx, tz) || 1;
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
      samples[i]!.curvature = -asin(Math.max(-1, Math.min(1, cross))) / ds;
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
    const len = hypot(tx, tz) || 1;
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
    return atan2(f.tx, f.tz);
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
    // runs for every kart every step (128 of them in a Rampage): `i` is already wrapped
    const scan = (i: number) => {
      const p = this.samples[i]!;
      const ex = p.x - x;
      const ez = p.z - z;
      const d = ex * ex + ez * ez;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    };
    if (hint !== undefined && hint >= 0) {
      const window = 60;
      let i = (((hint - window) % n) + n) % n;
      for (let c = 0; c <= window * 2; c++) {
        scan(i);
        if (++i === n) i = 0;
      }
      // If we ended up far from the line (teleport/respawn), fall back to a full scan.
      if (bestD > 30 * 30) for (let j = 0; j < n; j++) scan(j);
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
 * Walk a list of pieces from the origin (heading +Z, yaw increasing to the
 * left) and return points every `step` metres. Any small closing error is
 * spread along the lap so the loop joins up; `gap` reports its size so tests
 * can check a layout really closes.
 */
export function layoutPoints(pieces: TrackPiece[], step = 4): { points: [number, number][]; gap: number; headingError: number } {
  let x = 0;
  let z = 0;
  let h = 0;
  const pts: [number, number][] = [[0, 0]];
  for (const p of pieces) {
    if ('straight' in p) {
      const n = Math.max(1, Math.round(p.straight / step));
      for (let i = 0; i < n; i++) {
        x += (sin(h) * p.straight) / n;
        z += (cos(h) * p.straight) / n;
        pts.push([x, z]);
      }
    } else {
      const total = (p.turn * Math.PI) / 180;
      const n = Math.max(2, Math.round((Math.abs(total) * p.r) / step));
      const dh = total / n;
      // exact chord of each sub-arc, so the polyline sits on the circle
      const chord = 2 * p.r * sin(Math.abs(dh) / 2);
      for (let i = 0; i < n; i++) {
        const mid = h + dh / 2;
        x += sin(mid) * chord;
        z += cos(mid) * chord;
        h += dh;
        pts.push([x, z]);
      }
    }
  }
  const gx = x;
  const gz = z;
  const gap = hypot(gx, gz);
  const headingError = Math.abs(atan2(sin(h), cos(h)));
  // drop the duplicate end point and spread the gap over the lap
  pts.pop();
  const n = pts.length;
  const points = pts.map(([px, pz], i): [number, number] => [px - (gx * i) / n, pz - (gz * i) / n]);
  return { points, gap, headingError };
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

interface Pt {
  x: number;
  z: number;
}

/**
 * A closed centripetal Catmull-Rom loop with arc-length spacing. The same
 * maths as three.js's CatmullRomCurve3 (200 arc-length divisions), ported so
 * the simulation doesn't need three and so it is exactly reproducible on any
 * JS engine: pow(d², 0.25) became sqrt(sqrt(d²)), which IEEE 754 fixes to the bit.
 */
class CentripetalLoop {
  private readonly lengths: number[] = [0];
  readonly length: number;

  constructor(private readonly points: Pt[], divisions = 200) {
    let last = this.point(0);
    let sum = 0;
    for (let i = 1; i <= divisions; i++) {
      const cur = this.point(i / divisions);
      const dx = cur.x - last.x;
      const dz = cur.z - last.z;
      sum += Math.sqrt(dx * dx + dz * dz);
      this.lengths.push(sum);
      last = cur;
    }
    this.length = sum;
  }

  /** `count` points evenly spaced by distance, starting at the first control point. */
  spacedPoints(count: number): Pt[] {
    const out: Pt[] = [];
    for (let d = 0; d < count; d++) out.push(this.point(this.distanceToT((d / count) * this.length)));
    return out;
  }

  private distanceToT(target: number): number {
    const L = this.lengths;
    const last = L.length - 1;
    let low = 0;
    let high = last;
    while (low <= high) {
      const i = Math.floor(low + (high - low) / 2);
      const c = L[i]! - target;
      if (c < 0) low = i + 1;
      else if (c > 0) high = i - 1;
      else {
        high = i;
        break;
      }
    }
    const i = high;
    if (L[i] === target) return i / last;
    return (i + (target - L[i]!) / (L[i + 1]! - L[i]!)) / last;
  }

  /** Point at parameter t in 0..1 around the loop. */
  private point(t: number): Pt {
    const pts = this.points;
    const l = pts.length;
    const p = l * t;
    let i = Math.floor(p);
    const w = p - i;
    i += i > 0 ? 0 : (Math.floor(Math.abs(i) / l) + 1) * l;
    const p0 = pts[(i - 1) % l]!;
    const p1 = pts[i % l]!;
    const p2 = pts[(i + 1) % l]!;
    const p3 = pts[(i + 2) % l]!;
    let dt0 = quarterPowDist(p0, p1);
    let dt1 = quarterPowDist(p1, p2);
    let dt2 = quarterPowDist(p2, p3);
    if (dt1 < 1e-4) dt1 = 1;
    if (dt0 < 1e-4) dt0 = dt1;
    if (dt2 < 1e-4) dt2 = dt1;
    return {
      x: cubic(p0.x, p1.x, p2.x, p3.x, dt0, dt1, dt2, w),
      z: cubic(p0.z, p1.z, p2.z, p3.z, dt0, dt1, dt2, w),
    };
  }
}

/** |a - b|^0.5, the centripetal knot spacing */
function quarterPowDist(a: Pt, b: Pt): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(Math.sqrt(dx * dx + dz * dz));
}

function cubic(x0: number, x1: number, x2: number, x3: number, dt0: number, dt1: number, dt2: number, t: number): number {
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
  t1 *= dt1;
  t2 *= dt1;
  const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  const c3 = 2 * x1 - 2 * x2 + t1 + t2;
  const tt = t * t;
  return x1 + t1 * t + c2 * tt + c3 * (tt * t);
}
