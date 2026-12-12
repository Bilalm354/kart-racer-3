/**
 * Arcade kart handling model.
 *
 * Pure and deterministic: no three.js or Rapier objects in here, so it can be
 * unit tested and, later, run on a server for multiplayer. It works out the
 * velocity the kart *wants*. The game then hands that to the physics engine,
 * which resolves collisions with walls and the ground.
 *
 * Conventions: Y is up. Heading `yaw` 0 faces +Z, and the forward vector is
 * (sin yaw, 0, cos yaw). Steering right is a positive `steer`.
 */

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
  boostTime: number;
  /** seconds left in the current hop (visual + allows starting a drift) */
  hopTime: number;
  grounded: boolean;
  /** previous frame's drift button, for edge detection */
  driftHeld: boolean;
}

export interface StepEnv {
  surface: Surface;
  onBoostPad: boolean;
}

export type KartEvent =
  | { type: 'hop' }
  | { type: 'drift-start'; dir: -1 | 1 }
  | { type: 'drift-level'; level: DriftLevel }
  | { type: 'drift-end'; level: DriftLevel }
  | { type: 'boost'; source: 'drift' | 'pad'; duration: number };

export const TUNING = {
  maxSpeed: 30,
  accel: 24,
  brakeDecel: 42,
  reverseMax: 10,
  reverseAccel: 16,
  coastDragLinear: 0.55,
  coastDragConst: 2.5,
  grassSpeedFactor: 0.5,
  grassDecel: 28,
  boostSpeedFactor: 1.4,
  boostAccel: 40,
  turnRate: 2.5,
  minTurnSpeed: 6,
  steerResponse: 12,
  grip: 14,
  driftGrip: 2.6,
  driftMinSpeed: 11,
  driftKeepSpeed: 7,
  driftBaseRate: 1.1,
  driftAdjustRate: 0.75,
  driftChargeThresholds: [0.7, 1.55, 2.5] as const,
  driftBoostDurations: [0, 0.55, 0.95, 1.45] as const,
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
    boostTime: 0,
    hopTime: 0,
    grounded: true,
    driftHeld: false,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function forwardSpeed(s: KartState): number {
  return s.vx * Math.sin(s.yaw) + s.vz * Math.cos(s.yaw);
}

export function horizontalSpeed(s: KartState): number {
  return Math.hypot(s.vx, s.vz);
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
  const sin0 = Math.sin(s.yaw);
  const cos0 = Math.cos(s.yaw);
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
      events.push({ type: 'drift-start', dir: s.driftDir });
    }
  } else if (!input.drift || vF0 < T.driftKeepSpeed) {
    const level = s.driftLevel;
    events.push({ type: 'drift-end', level });
    // Only a clean release pays out; stalling the drift gives nothing.
    if (level > 0 && !input.drift) {
      const duration = T.driftBoostDurations[level];
      s.boostTime = Math.max(s.boostTime, duration);
      events.push({ type: 'boost', source: 'drift', duration });
    }
    s.driftDir = 0;
    s.driftCharge = 0;
    s.driftLevel = 0;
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
  if (s.driftDir !== 0) {
    const into = clamp(targetSteer * s.driftDir, -1, 1);
    yawRate = -s.driftDir * (T.driftBaseRate + T.driftAdjustRate * into);
  } else {
    const speedFactor =
      clamp(Math.abs(vF0) / T.minTurnSpeed, 0, 1) * (1 - 0.22 * clamp(Math.abs(vF0) / T.maxSpeed, 0, 1));
    const dir = vF0 >= 0 ? 1 : -1;
    yawRate = -s.steer * T.turnRate * speedFactor * dir;
  }
  s.yaw += yawRate * dt;

  const sinY = Math.sin(s.yaw);
  const cosY = Math.cos(s.yaw);
  let vF = s.vx * sinY + s.vz * cosY; // forward
  let vR = -s.vx * cosY + s.vz * sinY; // right (lateral)

  // --- Boost
  if (env.onBoostPad && s.boostTime < T.padBoostDuration) {
    if (s.boostTime <= 0.05) events.push({ type: 'boost', source: 'pad', duration: T.padBoostDuration });
    s.boostTime = T.padBoostDuration;
  }
  const boosting = s.boostTime > 0;
  s.boostTime = Math.max(0, s.boostTime - dt);

  // --- Speed caps
  let cap = T.maxSpeed;
  if (env.surface === 'grass' && !boosting) cap *= T.grassSpeedFactor;
  if (boosting) cap *= T.boostSpeedFactor;

  // --- Longitudinal
  if (boosting) {
    vF += T.boostAccel * dt;
  } else if (input.throttle > 0 && input.brake === 0) {
    const ratio = clamp(vF / cap, 0, 1);
    vF += T.accel * input.throttle * (1 - ratio * ratio) * dt;
  } else if (input.brake > 0) {
    if (vF > 0.5) vF -= T.brakeDecel * input.brake * dt;
    else vF = Math.max(-T.reverseMax, vF - T.reverseAccel * input.brake * dt);
  } else {
    const drag = (T.coastDragLinear * Math.abs(vF) + T.coastDragConst) * dt;
    vF = Math.abs(vF) <= drag ? 0 : vF - Math.sign(vF) * drag;
  }

  // --- Lateral grip. Most of the sideways momentum is turned into forward
  // speed instead of being thrown away, so cornering doesn't feel sluggish.
  const grip = s.driftDir !== 0 ? T.driftGrip : T.grip;
  const newR = vR * Math.exp(-grip * dt);
  if (vF > 0) vF = Math.sqrt(vF * vF + 0.9 * (vR * vR - newR * newR));
  vR = newR;

  if (vF > cap) vF = Math.max(cap, vF - T.grassDecel * dt);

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
 */
export function applyResolvedMovement(
  s: KartState,
  desired: { x: number; y: number; z: number },
  moved: { x: number; y: number; z: number },
  grounded: boolean,
  dt: number,
  wallNormal: { x: number; z: number } | null,
): number {
  s.x += moved.x;
  s.y += moved.y;
  s.z += moved.z;
  s.grounded = grounded;
  if (grounded && s.vy < 0) s.vy = 0;

  let impact = 0;
  const blockedX = desired.x - moved.x;
  const blockedZ = desired.z - moved.z;
  if (wallNormal && Math.hypot(blockedX, blockedZ) > 1e-4) {
    const into = s.vx * wallNormal.x + s.vz * wallNormal.z; // negative when moving into wall
    if (into < 0) {
      impact = -into;
      const bounce = impact > 6 ? 0.35 : 0.05;
      s.vx -= (1 + bounce) * into * wallNormal.x;
      s.vz -= (1 + bounce) * into * wallNormal.z;
      // scrub a bit of speed so wall-riding isn't faster than driving clean
      const scrub = Math.exp(-dt * 2.5);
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
