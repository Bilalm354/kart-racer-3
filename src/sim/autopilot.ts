import { atan2, cos, hypot, sin } from '../core/detMath.js';
import type { KartInput, KartState } from './kartPhysics.js';
import { forwardSpeed, gripYawRate, TUNING } from './kartPhysics.js';
import type { TrackPath } from '../track/trackPath.js';
import { lineLateralAt, racingLine, type RacingLine } from '../track/racingLine.js';

export interface AutopilotOptions {
  /** drift through corners that are tight enough (on by default) */
  drift?: boolean;
  /** metres to the right of the centerline to aim for */
  lateralBias?: number;
  /** 0..1: how closely it follows the racing line (0 = the centreline plus its bias) */
  cornerCut?: number;
  /** 0..1.05: fraction of the cornering limit it trusts; lower = brakes earlier and harder */
  pace?: number;
  /** cap on throttle, 0..1, for gentler drivers */
  throttle?: number;
  /** how tight a bend (radius, m) has to be before it bothers to drift */
  driftBelowRadius?: number;
  /** lift to a lane's speed through a pinch point (default on; the Rampage hunter keeps its foot down) */
  laneLift?: boolean;
  /** brakes this many metres later than it should, so it dives in and runs a little wide */
  lateBrake?: number;
  /** metres it moves toward the outside of a bend (+) or the inside (-) */
  bendBias?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Average curvature (1/m, + = left) between `from` and `from + distance` ahead of `s`. */
export function curvatureAhead(path: TrackPath, s: number, from: number, distance: number): number {
  const n = path.samples.length;
  const step = path.length / n;
  const i0 = Math.floor(path.wrap(s + from) / step);
  const count = Math.max(1, Math.round(distance / step));
  let sum = 0;
  for (let i = 0; i < count; i++) sum += path.samples[(i0 + i) % n]!.curvature;
  return sum / count;
}

/**
 * Fastest speed allowed right now so the kart can still slow down in time for
 * every bend up to `to` metres ahead: each point's cornering limit plus the
 * braking room to reach it. (Planning against only the single tightest point
 * brakes too late when that point is deep inside a hairpin.)
 */
function speedAllowedAhead(
  path: TrackPath, line: RacingLine, cut: number, s: number, to: number,
  limitFor: (radius: number, grip: number) => number, late = 0,
): number {
  const { radius, grip } = cornerLimits(path, line, cut);
  const n = path.samples.length;
  const step = path.length / n;
  let allowed = Infinity;
  for (let d = 0; d <= to; d += step) {
    const i = Math.floor(path.wrap(s + d) / step) % n;
    const limit = limitFor(radius[i]!, grip[i]!);
    // the braking room only ever adds to it
    if (limit >= allowed) continue;
    const room = Math.max(0, d - 4 + late);
    allowed = Math.min(allowed, Math.sqrt(limit * limit + 2 * TUNING.brakeDecel * 0.8 * room));
  }
  return allowed;
}

/** Fastest speed the grip handling can hold on a circle of `radius` metres. */
function gripCornerSpeed(radius: number): number {
  // Solve v / r = gripYawRate(v) for v: below top speed the turn rate falls
  // linearly with speed; above it, it stays at its top-speed value.
  const T = TUNING;
  const a = T.turnRate;
  const b = T.highSpeedTurnLoss;
  const below = (a * radius) / (1 + (a * b * radius) / T.maxSpeed);
  const v = below <= T.maxSpeed ? below : a * (1 - b) * radius;
  return Math.max(6, Math.min(T.maxSpeed * T.boostSpeedFactor, v));
}

interface CornerLimits {
  radius: Float64Array;
  grip: Float64Array;
}

const limitsCache = new WeakMap<TrackPath, Map<number, CornerLimits>>();

/**
 * The radius a driver who cuts corners by `cut` takes at each path sample, and
 * the grip speed there. Worked out once per track and driver habit: with 128
 * karts in a Rampage this was the biggest cost of a step.
 */
function cornerLimits(path: TrackPath, line: RacingLine, cut: number): CornerLimits {
  let byCut = limitsCache.get(path);
  if (!byCut) limitsCache.set(path, (byCut = new Map()));
  let hit = byCut.get(cut);
  if (!hit) {
    const n = path.samples.length;
    hit = { radius: new Float64Array(n), grip: new Float64Array(n) };
    for (let i = 0; i < n; i++) {
      const k = Math.abs(path.samples[i]!.curvature) * (1 - cut) + line.curvature[i]! * cut;
      hit.radius[i] = 1 / Math.max(1e-4, k);
      hit.grip[i] = gripCornerSpeed(hit.radius[i]!);
    }
    byCut.set(cut, hit);
  }
  return hit;
}

/** Stick position (-1 out .. 1 into) that gives a drift circle of `radius` metres. */
function intoForRadius(radius: number): number {
  const T = TUNING;
  if (radius <= T.driftRadius) return clamp((T.driftRadius - radius) / (T.driftRadius - T.driftRadiusIn), 0, 1);
  return -clamp((radius - T.driftRadius) / (T.driftRadiusOut - T.driftRadius), 0, 1);
}

/**
 * A driver that follows a racing line with pure pursuit, plans its speed for
 * the corners ahead and drifts through the tighter ones. It drives the kart on
 * the title screen and in tests, and every AI rival is one of these with its
 * own options (line, pace, drift habits).
 */
export function autopilot(kart: KartState, path: TrackPath, s: number, opts: AutopilotOptions = {}): KartInput {
  const {
    drift = true, lateralBias = 0, cornerCut = 0.9, pace = 0.97, throttle = 1, driftBelowRadius = 70, laneLift = true, lateBrake = 0,
    bendBias = 0,
  } = opts;
  const half = path.def.width / 2;
  const speed = forwardSpeed(kart);
  const v = Math.max(0, speed);

  // --- Where to aim: a point ahead on the racing line (blended with the
  // driver's own bias, so rivals don't all drive in single file).
  const line = racingLine(path);
  const look = 6 + v * 0.4;
  const aimS = s + look;
  // a bend of 40 m radius or tighter gets the whole bias; left bends (+) have their outside on the right (+)
  const sweep = bendBias ? bendBias * clamp(curvatureAhead(path, aimS, -8, 16) * 40, -1, 1) : 0;
  let lateral = clamp(lineLateralAt(path, line, aimS) * cornerCut + lateralBias + sweep, -(half - 2.5), half - 2.5);
  // squeeze through a pinch point (the Scrapyard's tyre walls) instead of aiming at them, and lift for it
  let laneSpeed = Infinity;
  for (const lane of path.def.lanes ?? []) {
    const span = path.wrap(lane.to - lane.from);
    if (path.wrap(aimS - lane.from) <= span || path.wrap(s - lane.from) <= span) {
      lateral = clamp(lateral, -lane.half, lane.half);
      if (laneLift && lane.speed !== undefined && path.wrap(s + v * 0.8 - lane.from) <= span) laneSpeed = Math.min(laneSpeed, lane.speed);
    }
  }
  const ahead = path.frameAt(aimS);
  const tx = ahead.x + ahead.rx * lateral - kart.x;
  const tz = ahead.z + ahead.rz * lateral - kart.z;

  // Steer by where the kart is going (its velocity), not where its nose
  // points, so it doesn't under-steer when sliding.
  const hs = hypot(kart.vx, kart.vz);
  // In a drift, aim with a heading between the two: the velocity swings to
  // the nose the moment the drift ends.
  let heading = hs > 3 && speed > 0 ? atan2(kart.vx, kart.vz) : kart.yaw;
  if (kart.driftDir !== 0) {
    const d = atan2(sin(kart.yaw - heading), cos(kart.yaw - heading));
    heading += d * 0.3;
  }
  const fx = sin(heading);
  const fz = cos(heading);
  const along = tx * fx + tz * fz;
  const right = tx * -fz + tz * fx;
  const dist2 = Math.max(1, tx * tx + tz * tz);
  // pure pursuit: curvature of the arc through the target, + = turn right
  let kRight = (2 * right) / dist2;
  if (along < 0) kRight = Math.sign(right || 1) * 0.2; // target behind us: turn hard

  // --- Drift through sustained, tight-enough bends.
  let wantDrift = false;
  let steer: number;
  // Not drifting yet: look one hop further, since a drift picks its side
  // `driftDecide` after the button goes down.
  const bend = curvatureAhead(path, s, kart.driftDir === 0 ? 2 + v * TUNING.driftDecide : 2, 18);
  const bendDir = bend > 0 ? -1 : 1; // left bend = drift left (-1)
  const bendRadius = 1 / Math.max(1e-4, Math.abs(bend));
  if (drift) {
    if (kart.driftDir !== 0) {
      // keep drifting while the bend lasts and the line still wants this way
      // ...and let go early if the nose already points past the exit, so
      // the boost fires down the road instead of into the barrier.
      const aimYaw = atan2(tx, tz);
      let noseErr = aimYaw - kart.yaw;
      noseErr = atan2(sin(noseErr), cos(noseErr)) * -kart.driftDir; // + = still turning in
      const ending = Math.abs(curvatureAhead(path, s, 8, 14)) < Math.abs(bend) * 0.6;
      wantDrift = kart.driftDir === bendDir && bendRadius < driftBelowRadius * 1.6
        && kRight * kart.driftDir > -0.004 && !(ending && noseErr < -0.05);
    } else {
      wantDrift = bendRadius < driftBelowRadius && v > TUNING.driftMinSpeed + 5 && kRight * bendDir > 0.006;
      // already in the hop: commit to it rather than letting go mid-decision
      if (kart.driftHeld && bendRadius < driftBelowRadius * 1.6 && v > TUNING.driftMinSpeed) wantDrift = true;
    }
  }
  if (kart.driftDir !== 0 && wantDrift) {
    const radius = 1 / Math.max(1e-4, Math.abs(kRight)) * (kRight * kart.driftDir > 0 ? 1 : 10);
    steer = intoForRadius(radius) * kart.driftDir;
  } else {
    steer = clamp((v * kRight * 1.15) / Math.max(0.3, gripYawRate(v)), -1, 1);
    // a drift only starts with real steering input
    if (wantDrift && kart.driftDir === 0) steer = bendDir * Math.max(0.45, Math.abs(steer));
    if (speed < 0) steer = -steer;
  }

  // --- Speed: brake for corners the current handling can't take flat out.
  const horizon = 10 + (v * v) / (2 * TUNING.brakeDecel) + v * 0.4;
  // A drift holds a tight circle at any normal speed, but a boost carried
  // into a hairpin slides wide, so even drifters come off the boost first.
  const limitFor = (radius: number, grip: number) => {
    if (!drift || radius >= driftBelowRadius) return grip * pace;
    const driftLimit = radius > TUNING.driftRadiusIn * 1.1 ? TUNING.maxSpeed * (radius < 40 ? 1.02 : 1.25) : 0;
    return Math.max(grip, driftLimit) * pace;
  };
  const allowed = Math.min(laneSpeed, speedAllowedAhead(path, line, cornerCut, s, horizon, limitFor, lateBrake));
  let thr = throttle;
  let brake = 0;
  if (v > allowed + 1.5) {
    thr = 0;
    brake = clamp((v - allowed) / 6, 0.3, 1);
  } else if (v > allowed) {
    thr = 0;
  }

  return { throttle: thr, brake, steer, drift: wantDrift };
}
