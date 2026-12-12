import type { KartInput, KartState } from './kartPhysics';
import { forwardSpeed } from './kartPhysics';
import type { TrackPath } from '../track/trackPath';

export interface AutopilotOptions {
  /** drift through corners that are tight enough (on by default) */
  drift?: boolean;
  /** metres to the right of the centerline to aim for */
  lateralBias?: number;
}

/** Average curvature (1/m, + = left) over the next `distance` metres. */
function curvatureAhead(path: TrackPath, s: number, from: number, distance: number): number {
  const n = path.samples.length;
  const step = path.length / n;
  const i0 = Math.floor(path.wrap(s + from) / step);
  const count = Math.max(1, Math.round(distance / step));
  let sum = 0;
  for (let i = 0; i < count; i++) sum += path.samples[(i0 + i) % n]!.curvature;
  return sum / count;
}

/**
 * A simple driver that chases a point further along the centerline and
 * drifts through long corners. It drives the kart on the title screen and in
 * automated tests, and is the seed of future AI opponents.
 */
export function autopilot(kart: KartState, path: TrackPath, s: number, opts: AutopilotOptions = {}): KartInput {
  const { drift = true, lateralBias = 0 } = opts;
  const speed = forwardSpeed(kart);
  const look = 9 + Math.max(0, speed) * 0.55;
  const ahead = path.frameAt(s + look);
  const tx = ahead.x + ahead.rx * lateralBias;
  const tz = ahead.z + ahead.rz * lateralBias;
  const desiredYaw = Math.atan2(tx - kart.x, tz - kart.z);
  let diff = desiredYaw - kart.yaw;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  // yaw increases to the left, steer is positive to the right
  const steer = Math.max(-1, Math.min(1, -diff * 2.8));

  // Drift while a sustained bend is coming up; let go as it straightens out.
  let wantDrift = false;
  if (drift) {
    const bend = curvatureAhead(path, s, 0, 22);
    const bendDir = bend > 0 ? -1 : 1; // left bend = steer left = drift -1
    if (kart.driftDir !== 0) {
      wantDrift = Math.abs(bend) > 1 / 90 && kart.driftDir === bendDir;
    } else {
      wantDrift = Math.abs(bend) > 1 / 50 && speed > 16 && Math.sign(steer) === bendDir && Math.abs(steer) > 0.3;
    }
  }

  const sharp = Math.abs(diff) > 0.55 && speed > 17;
  return {
    throttle: sharp ? 0 : 1,
    brake: sharp ? 0.6 : 0,
    steer,
    drift: wantDrift,
  };
}
