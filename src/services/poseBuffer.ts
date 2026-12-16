/**
 * The live rival's recent poses, for drawing it smoothly: interpolated
 * between samples like a ghost, guessed ahead from its speed for a moment if
 * packets stop, then held still. Pure, so it is unit tested.
 */
import type { LivePose } from '../shared/liveProtocol';

/** how far past the newest pose we keep guessing */
export const MAX_EXTRAPOLATE_S = 0.3;
const KEEP_S = 2;

function lerpAngle(a: number, b: number, f: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * f;
}

export class PoseBuffer {
  private poses: LivePose[] = [];

  push(list: LivePose[]) {
    for (const p of list) {
      const last = this.poses[this.poses.length - 1];
      if (last && p.t <= last.t) continue; // late or repeated
      this.poses.push(p);
    }
    const newest = this.poses[this.poses.length - 1];
    if (newest) {
      const cut = this.poses.findIndex((p) => p.t >= newest.t - KEEP_S);
      if (cut > 0) this.poses.splice(0, cut);
    }
  }

  clear() {
    this.poses = [];
  }

  get newest(): LivePose | undefined {
    return this.poses[this.poses.length - 1];
  }

  /** Where the rival was at race time `t` (seconds since GO), or null before any pose. */
  sample(t: number): LivePose | null {
    const ps = this.poses;
    const last = ps[ps.length - 1];
    if (!last) return null;
    if (t >= last.t) {
      const dt = Math.min(t - last.t, MAX_EXTRAPOLATE_S);
      return {
        ...last,
        t,
        x: last.x + Math.sin(last.yaw) * last.speed * dt,
        z: last.z + Math.cos(last.yaw) * last.speed * dt,
        progress: last.progress + last.speed * dt,
      };
    }
    // before the oldest pose (or only one so far): hold it
    if (ps.length < 2 || t <= ps[0]!.t) return { ...ps[0]!, t };
    let i = ps.length - 2;
    while (i > 0 && ps[i]!.t > t) i--;
    const a = ps[i]!;
    const b = ps[i + 1]!;
    if (t <= a.t) return { ...a, t };
    const f = (t - a.t) / (b.t - a.t);
    const mix = (u: number, v: number) => u + (v - u) * f;
    return {
      t,
      x: mix(a.x, b.x),
      y: mix(a.y, b.y),
      z: mix(a.z, b.z),
      yaw: lerpAngle(a.yaw, b.yaw, f),
      speed: mix(a.speed, b.speed),
      drift: f < 0.5 ? a.drift : b.drift,
      progress: mix(a.progress, b.progress),
      driftLevel: f < 0.5 ? a.driftLevel : b.driftLevel,
      boostTime: mix(a.boostTime ?? 0, b.boostTime ?? 0),
      boostPower: mix(a.boostPower ?? 0, b.boostPower ?? 0),
      boostStrength: f < 0.5 ? a.boostStrength : b.boostStrength,
    };
  }
}
