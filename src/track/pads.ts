import { atan2, cos, sin } from '../core/detMath.js';
import type { TrackPath } from './trackPath.js';

/** Where a boost pad sits on the track. Pure, so the headless sim can use it. */
export interface BoostPadSpot {
  s: number;
  lateral: number;
  x: number;
  z: number;
  yaw: number;
  halfLength: number;
  halfWidth: number;
}

export function placePads(path: TrackPath): BoostPadSpot[] {
  const def = path.def;
  const startS = def.startAt * path.length;
  return def.boostPads.map((p) => {
    const s = path.wrap(p.at * path.length + startS);
    const f = path.frameAt(s);
    return {
      s,
      lateral: p.lateral,
      x: f.x + f.rx * p.lateral,
      z: f.z + f.rz * p.lateral,
      yaw: atan2(f.tx, f.tz),
      halfLength: 2.5,
      halfWidth: 1.6,
    };
  });
}

/** Beyond this on either axis (m) no pad can be under you: more than a pad's half diagonal. */
const PAD_NEAR = 5;

/** Is a point on one of the pads? */
export function onBoostPad(pads: BoostPadSpot[], x: number, z: number): boolean {
  for (const p of pads) {
    const dx = x - p.x;
    const dz = z - p.z;
    // far off: skip the trig (every kart asks about every pad, every step)
    if (Math.abs(dx) > PAD_NEAR || Math.abs(dz) > PAD_NEAR) continue;
    const along = dx * sin(p.yaw) + dz * cos(p.yaw);
    const side = -dx * cos(p.yaw) + dz * sin(p.yaw);
    if (Math.abs(along) <= p.halfLength && Math.abs(side) <= p.halfWidth + 0.4) return true;
  }
  return false;
}
