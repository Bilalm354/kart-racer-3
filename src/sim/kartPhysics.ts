/**
 * Arcade kart handling model.
 *
 * Pure and deterministic: no three.js, DOM or browser objects in here, so it
 * can be unit tested and, later, run on a server for multiplayer. It works out
 * the velocity the kart *wants*. The game then hands that to the collision
 * world (core/physics.ts), which resolves walls and the ground.
 *
 * Conventions: Y is up. Heading `yaw` 0 faces +Z, and the forward vector is
 * (sin yaw, 0, cos yaw). Steering right is a positive `steer`.
 */
import { cos, exp, hypot, pow, sin } from '../core/detMath.js';

export type Surface = 'road' | 'grass';

export interface KartInput {
  /** 0..1 */
  throttle: number;
  /** 0..1, also reverses when slow */
  brake: number;
  /** -1 (left) .. 1 (right) */
  steer: number;
  /** drift / hop button held */
  drift: boolean;
  /** use-item button held (a fresh press fires a stored boost; see raceSim) */
  item?: boolean;
}

export const NO_INPUT: Readonly<KartInput> = { throttle: 0, brake: 0, steer: 0, drift: false };

export type DriftLevel = 0 | 1 | 2 | 3;

export interface KartState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vy: number;
  vz: number;
  /** smoothed steering, -1..1 */
  steer: number;
  /** -1 left, 1 right, 0 not drifting */
  driftDir: -1 | 0 | 1;
  driftCharge: number;
  driftLevel: DriftLevel;
  /**
   * Slide-in at the start of a drift, 0..1 (1 = caught). Until it catches, the
   * nose swings out while the kart keeps sliding the way it was going.
   */
  driftSlide: number;
  boostTime: number;
  /** 0..1, eases in when a boost starts and tapers out after it ends */
  boostPower: number;
  /** how strong the current boost is, 0..1 of the full boost speed (drift boosts are gentler) */
  boostStrength: number;
  /** smoothed throttle pedal, 0..1 */
  pedal: number;
  /** seconds left of a stalled engine (a jumped start): no drive while > 0 */
  stallTime: number;
  /** seconds left in the current hop (visual + allows starting a drift) */
  hopTime: number;
  grounded: boolean;
  /** previous frame's drift button, for edge detection */
  driftHeld: boolean;
}

export interface StepEnv {
  surface: Surface;
  onBoostPad: boolean;
  /** top-speed multiplier, for AI difficulty (default 1) */
  speedScale?: number;
}

export type KartEvent =
  | { type: 'hop' }
  | { type: 'drift-start'; dir: -1 | 1 }
  | { type: 'drift-level'; level: DriftLevel }
  | { type: 'drift-end'; level: DriftLevel }
  | { type: 'boost'; source: 'drift' | 'pad' | 'item'; duration: number };

export const TUNING = {
  maxSpeed: 37.5,
  /** peak acceleration (m/s²); it eases off as the kart nears top speed */
  accel: 28,
  /** how quickly the throttle pedal follows the input (1/s), so launches build instead of jolting */
  throttleResponse: 7,
  brakeDecel: 40,
  reverseMax: 10,
  reverseAccel: 16,
  coastDragLinear: 0.55,
  coastDragConst: 2.5,
  grassSpeedFactor: 0.5,
  grassDecel: 28,
  boostSpeedFactor: 1.4,
  boostAccel: 34,
  /** boost power ramps in at this rate (1/s)... */
  boostRiseRate: 7,
  /** ...and tapers out at this one, so speed eases back to normal */
  boostFallRate: 1.2,
  /** how quickly speed over the cap bleeds away (1/s, exponential) */
  overspeedDecay: 1.6,
  /** grip turning: yaw rate at low speed (rad/s); it falls with speed so hairpins need a lift or a drift */
  turnRate: 2.7,
  highSpeedTurnLoss: 0.6,
  minTurnSpeed: 6,
  steerResponse: 12,
  grip: 14,
  driftGrip: 4,
  driftMinSpeed: 11,
  /** holding DRIFT below this forward speed (m/s) reverses, so phones need no BRAKE button to back off a wall */
  driftReverseBelow: 3,
  driftKeepSpeed: 7,
  /**
   * Slide-in: a new drift skids straight on for driftSlideSlow s (at
   * driftMinSpeed) up to driftSlideFast s (at top speed) while the nose swings
   * out driftSlideAngle rad, with almost no sideways grip, then it catches and
   * follows the drift circle. Steering into the drift catches it sooner.
   */
  driftSlideSlow: 0.1,
  driftSlideFast: 0.3,
  driftSlideAngle: 0.21,
  driftSlideGrip: 0.6,
  driftSlideSteerCatch: 0.6,
  /** drift circle radius (m) when steering into the drift, neutral, and out of it */
  driftRadiusIn: 13.5,
  driftRadius: 33,
  driftRadiusOut: 82.5,
  /**
   * Steering hard into a drift scrubs speed (m/s² at full lock, fading to 0 at
   * half lock) down to driftScrubFloor, so the slide outward shrinks and a
   * full-lock drift holds a hairpin without the brake (which a thumb on the
   * DRIFT button can't reach).
   */
  driftScrubDecel: 14,
  driftScrubFloor: 22,
  driftChargeThresholds: [0.7, 1.55, 2.5] as const,
  driftBoostDurations: [0, 0.55, 0.95, 1.45] as const,
  /**
   * Drift boosts give this share of the full boost speed: enough to reward a
   * clean drift, gentle enough that the kart stays controllable on the exit.
   * Pads, stored boosts and rocket starts are full strength.
   */
  driftBoostStrength: 0.6,
  padBoostDuration: 1.25,
  hopDuration: 0.28,
  gravity: 32,
} as const;

export function createKartState(x = 0, z = 0, yaw = 0): KartState {
  return {
    x,
    y: 0,
    z,
    yaw,
    vx: 0,
    vy: 0,
    vz: 0,
    steer: 0,
    driftDir: 0,
    driftCharge: 0,
    driftLevel: 0,
    driftSlide: 1,
    boostTime: 0,
    boostPower: 0,
    boostStrength: 1,
    pedal: 0,
    stallTime: 0,
    hopTime: 0,
    grounded: true,
    driftHeld: false,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Fastest grip (non-drift) yaw rate at a forward speed, rad/s. */
export function gripYawRate(speed: number): number {
  const v = Math.abs(speed);
  return TUNING.turnRate * clamp(v / TUNING.minTurnSpeed, 0, 1) * (1 - TUNING.highSpeedTurnLoss * clamp(v / TUNING.maxSpeed, 0, 1));
}

/** How long a drift started at this forward speed slides before it catches, s (steering into it shortens it). */
export function driftSlideTime(speed: number): number {
  const T = TUNING;
  const k = clamp((speed - T.driftMinSpeed) / (T.maxSpeed - T.driftMinSpeed), 0, 1);
  return T.driftSlideSlow + (T.driftSlideFast - T.driftSlideSlow) * k;
}

/** Drift circle radius for how hard you steer into (+1) or out of (-1) the drift. */
export function driftRadius(into: number): number {
  const T = TUNING;
  const k = clamp(into, -1, 1);
  return k >= 0 ? T.driftRadius + (T.driftRadiusIn - T.driftRadius) * k : T.driftRadius + (T.driftRadius - T.driftRadiusOut) * k;
}

/**
 * Give the kart a boost of `duration` seconds (kept if a longer one is
 * running) at `strength` (0..1 of the full boost speed). A stronger boost
 * landing on a weaker one upgrades it.
 */
export function addBoost(s: KartState, duration: number, strength = 1) {
  s.boostStrength = s.boostTime > 0 ? Math.max(s.boostStrength, strength) : strength;
  s.boostTime = Math.max(s.boostTime, duration);
}

export function forwardSpeed(s: KartState): number {
  return s.vx * sin(s.yaw) + s.vz * cos(s.yaw);
}

export function horizontalSpeed(s: KartState): number {
  return hypot(s.vx, s.vz);
}

function levelForCharge(charge: number): DriftLevel {
  const [a, b, c] = TUNING.driftChargeThresholds;
  if (charge >= c) return 3;
  if (charge >= b) return 2;
  if (charge >= a) return 1;
  return 0;
}

/**
 * Advance the kart's intent by `dt` seconds. Mutates `s` and returns events
 * that happened (for sound and visual effects).
 */
export function stepKart(s: KartState, input: KartInput, env: StepEnv, dt: number): KartEvent[] {
  const events: KartEvent[] = [];
  const T = TUNING;

  // Steering smoothing makes digital (keyboard) input feel analog.
  const targetSteer = clamp(input.steer, -1, 1);
  s.steer += (targetSteer - s.steer) * Math.min(1, dt * T.steerResponse);

  // Turning first, then work in the new heading's frame.
  const sin0 = sin(s.yaw);
  const cos0 = cos(s.yaw);
  const vF0 = s.vx * sin0 + s.vz * cos0;

  // --- Hop and drift (needs forward speed)
  const driftPressed = input.drift && !s.driftHeld;
  s.driftHeld = input.drift;
  if (driftPressed && s.grounded && s.driftDir === 0) {
    s.hopTime = T.hopDuration;
    events.push({ type: 'hop' });
  }
  s.hopTime = Math.max(0, s.hopTime - dt);

  if (s.driftDir === 0) {
    // A drift starts while the button is held, you're steering and fast enough.
    if (input.drift && vF0 > T.driftMinSpeed && Math.abs(targetSteer) > 0.3) {
      s.driftDir = targetSteer > 0 ? 1 : -1;
      s.driftCharge = 0;
      s.driftLevel = 0;
      s.driftSlide = 0;
      events.push({ type: 'drift-start', dir: s.driftDir });
    }
  } else if (!input.drift || vF0 < T.driftKeepSpeed) {
    const level = s.driftLevel;
    events.push({ type: 'drift-end', level });
    // Only a clean release pays out; stalling the drift gives nothing.
    if (level > 0 && !input.drift) {
      const duration = T.driftBoostDurations[level];
      addBoost(s, duration, T.driftBoostStrength);
      events.push({ type: 'boost', source: 'drift', duration });
    }
    s.driftDir = 0;
    s.driftCharge = 0;
    s.driftLevel = 0;
    s.driftSlide = 1;
  } else {
    // Steering into the drift tightens it and charges faster: the skill part.
    const into = targetSteer * s.driftDir; // -1..1
    s.driftCharge += dt * (0.8 + 0.7 * Math.max(0, into)) * (env.surface === 'grass' ? 0.4 : 1);
    const level = levelForCharge(s.driftCharge);
    if (level !== s.driftLevel) {
      s.driftLevel = level;
      events.push({ type: 'drift-level', level });
    }
  }

  // --- Yaw
  let yawRate: number;
  const sliding = s.driftDir !== 0 && s.driftSlide < 1;
  if (sliding) {
    // Slide-in: swing the nose out at a pace that lands on driftSlideAngle as
    // the drift catches. The path barely bends (see grip below).
    const into = clamp(s.steer * s.driftDir, 0, 1);
    const rate = (1 + T.driftSlideSteerCatch * into) / driftSlideTime(vF0);
    const step = Math.min(1 - s.driftSlide, rate * dt);
    s.driftSlide += step;
    yawRate = (-s.driftDir * T.driftSlideAngle * step) / dt;
  } else if (s.driftDir !== 0) {
    // A drift follows a circle whose size you set with the stick: the same
    // feel at any speed, wide enough for sweepers, tight enough for hairpins.
    const into = clamp(s.steer * s.driftDir, -1, 1);
    yawRate = (-s.driftDir * Math.max(vF0, T.driftKeepSpeed)) / driftRadius(into);
  } else {
    const dir = vF0 >= 0 ? 1 : -1;
    yawRate = -s.steer * gripYawRate(vF0) * dir;
  }
  s.yaw += yawRate * dt;

  const sinY = sin(s.yaw);
  const cosY = cos(s.yaw);
  let vF = s.vx * sinY + s.vz * cosY; // forward
  let vR = -s.vx * cosY + s.vz * sinY; // right (lateral)

  // --- Boost: power eases in over a few frames and tapers out after the
  // boost ends, so speed swells and settles instead of snapping.
  if (env.onBoostPad && s.boostTime < T.padBoostDuration) {
    if (s.boostTime <= 0.05) events.push({ type: 'boost', source: 'pad', duration: T.padBoostDuration });
    addBoost(s, T.padBoostDuration);
  }
  const boosting = s.boostTime > 0;
  s.boostTime = Math.max(0, s.boostTime - dt);
  s.boostPower = boosting
    ? Math.min(1, s.boostPower + T.boostRiseRate * dt)
    : Math.max(0, s.boostPower - T.boostFallRate * dt);
  // smoothstep, so the taper has no corner at either end
  const power = s.boostPower * s.boostPower * (3 - 2 * s.boostPower) * s.boostStrength;

  // --- Throttle pedal follows the input with a short ease.
  s.stallTime = Math.max(0, s.stallTime - dt);
  const wantThrottle = s.stallTime > 0 ? 0 : clamp(input.throttle, 0, 1);
  s.pedal += (wantThrottle - s.pedal) * Math.min(1, dt * T.throttleResponse);
  if (wantThrottle === 0 && s.pedal < 0.02) s.pedal = 0;

  // --- Speed caps
  const onGrass = env.surface === 'grass';
  let cap = T.maxSpeed * (onGrass ? T.grassSpeedFactor + (1 - T.grassSpeedFactor) * power : 1);
  cap *= 1 + (T.boostSpeedFactor - 1) * power;
  cap *= env.speedScale ?? 1;

  // --- Longitudinal. Braking always wins, even over a boost. DRIFT held
  // while (nearly) stopped and not drifting brakes too, so it reverses.
  const brake = input.drift && s.driftDir === 0 && vF0 < T.driftReverseBelow ? 1 : input.brake;
  if (brake > 0) {
    if (vF > 0.5) vF -= T.brakeDecel * brake * dt;
    else vF = Math.max(-T.reverseMax, vF - T.reverseAccel * brake * dt);
  } else if (power > 0.01 && vF < cap) {
    vF = Math.min(cap, vF + T.boostAccel * power * dt);
  } else if (s.pedal > 0) {
    // strong pull off the line that eases off near top speed
    const ratio = clamp(vF / cap, 0, 1);
    vF += T.accel * s.pedal * (1 - pow(ratio, 2.4)) * dt;
  } else {
    const drag = (T.coastDragLinear * Math.abs(vF) + T.coastDragConst) * dt;
    vF = Math.abs(vF) <= drag ? 0 : vF - Math.sign(vF) * drag;
  }

  // --- Lateral grip. Most of the sideways momentum is turned into forward
  // speed instead of being thrown away, so cornering doesn't feel sluggish.
  const grip = sliding ? T.driftSlideGrip : s.driftDir !== 0 ? T.driftGrip : T.grip;
  const newR = vR * exp(-grip * dt);
  if (vF > 0) vF = Math.sqrt(vF * vF + 0.9 * (vR * vR - newR * newR));
  vR = newR;

  if (s.driftDir !== 0) {
    const hard = clamp((s.steer * s.driftDir - 0.5) / 0.5, 0, 1);
    if (hard > 0 && vF > T.driftScrubFloor) vF = Math.max(T.driftScrubFloor, vF - T.driftScrubDecel * hard * dt);
  }

  // Over the cap (a boost tapering out, or running onto grass): bleed the
  // extra off smoothly. Grass bites harder.
  if (vF > cap) {
    const over = vF - cap;
    const bleed = over * (1 - exp(-T.overspeedDecay * dt)) + (onGrass ? T.grassDecel * dt : 0);
    vF = Math.max(cap, vF - bleed);
  }

  s.vx = sinY * vF - cosY * vR;
  s.vz = cosY * vF + sinY * vR;

  // --- Vertical
  if (s.grounded) s.vy = Math.max(s.vy, -2);
  s.vy -= T.gravity * dt;

  return events;
}

/**
 * Apply the result of collision resolution: the engine moved us by (mx,my,mz)
 * instead of the desired delta. Speed into walls is removed with a little bounce.
 * Returns how hard we hit, in m/s.
 *
 * `softKeep` > 0 (Easy races): a soft barrier. No bounce or scrub; the kart
 * keeps that share of its speed, turned along the wall, so a glancing hit
 * costs a little instead of everything.
 */
export function applyResolvedMovement(
  s: KartState,
  desired: { x: number; y: number; z: number },
  moved: { x: number; y: number; z: number },
  grounded: boolean,
  dt: number,
  wallNormal: { x: number; z: number } | null,
  softKeep = 0,
): number {
  s.x += moved.x;
  s.y += moved.y;
  s.z += moved.z;
  s.grounded = grounded;
  if (grounded && s.vy < 0) s.vy = 0;

  let impact = 0;
  const blockedX = desired.x - moved.x;
  const blockedZ = desired.z - moved.z;
  if (wallNormal && hypot(blockedX, blockedZ) > 1e-4) {
    const into = s.vx * wallNormal.x + s.vz * wallNormal.z; // negative when moving into wall
    if (into < 0 && softKeep > 0) {
      impact = -into;
      const speed = hypot(s.vx, s.vz);
      s.vx -= into * wallNormal.x;
      s.vz -= into * wallNormal.z;
      const along = hypot(s.vx, s.vz);
      const keep = Math.max(along, speed * softKeep);
      if (along > 1e-3) {
        s.vx *= keep / along;
        s.vz *= keep / along;
      }
    } else if (into < 0) {
      impact = -into;
      const bounce = impact > 6 ? 0.35 : 0.05;
      s.vx -= (1 + bounce) * into * wallNormal.x;
      s.vz -= (1 + bounce) * into * wallNormal.z;
      // scrub a bit of speed so wall-riding isn't faster than driving clean
      const scrub = exp(-dt * 2.5);
      s.vx *= scrub;
      s.vz *= scrub;
      if (impact > 8 && s.driftDir !== 0) {
        s.driftDir = 0;
        s.driftCharge = 0;
        s.driftLevel = 0;
      }
    }
  }
  return impact;
}
