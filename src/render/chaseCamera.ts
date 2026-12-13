import { PerspectiveCamera, Vector3 } from 'three';
import type { KartState } from '../sim/kartPhysics';
import { forwardSpeed, TUNING } from '../sim/kartPhysics';

/**
 * Third-person camera that trails the kart. Position and heading are smoothed
 * separately so drifts swing the view a little rather than snapping it, and
 * the field of view widens with speed to sell the boost.
 */
export class ChaseCamera {
  readonly camera: PerspectiveCamera;
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private yaw = 0;
  private shake = 0;
  private fovKick = 0;
  private initialised = false;
  /** 0 = chase, >0 = slow orbit for the title screen */
  orbit = 0;
  private orbitAngle = 0;

  constructor() {
    this.camera = new PerspectiveCamera(70, 1, 0.3, 1800);
  }

  resize(width: number, height: number) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  addShake(amount: number) {
    this.shake = Math.min(1, this.shake + amount);
  }

  snap() {
    this.initialised = false;
  }

  update(k: KartState, dt: number, time: number) {
    const portrait = this.camera.aspect < 1;
    const speed = forwardSpeed(k);
    const speedRatio = Math.min(1.5, Math.max(0, speed / TUNING.maxSpeed));

    // Heading follows the kart with lag; while drifting it trails more.
    let diff = k.yaw - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const yawFollow = k.driftDir !== 0 ? 3.2 : 6;
    this.yaw += diff * Math.min(1, dt * yawFollow);
    if (!this.initialised) this.yaw = k.yaw;

    let distance = (portrait ? 8.2 : 6.4) + speedRatio * 1.4;
    let height = (portrait ? 3.6 : 2.7) + speedRatio * 0.3;
    let angle = this.yaw;
    if (this.orbit > 0) {
      this.orbitAngle += dt * this.orbit;
      angle = this.yaw + Math.PI * 0.75 + Math.sin(this.orbitAngle) * 0.9;
      distance = 9;
      height = 3.2;
    }

    const target = new Vector3(
      k.x - Math.sin(angle) * distance,
      k.y + height,
      k.z - Math.cos(angle) * distance,
    );
    const lookTarget = new Vector3(
      k.x + Math.sin(this.yaw) * 3,
      // on the title screen aim above the kart so it sits low in the frame, under the menu
      k.y + (this.orbit > 0 ? 3.4 : 1.1),
      k.z + Math.cos(this.yaw) * 3,
    );
    if (!this.initialised) {
      this.pos.copy(target);
      this.look.copy(lookTarget);
      this.initialised = true;
    }
    this.pos.lerp(target, Math.min(1, dt * 10));
    this.look.lerp(lookTarget, Math.min(1, dt * 14));

    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      const s = this.shake * 0.35;
      this.camera.position.x += Math.sin(time * 71) * s;
      this.camera.position.y += Math.sin(time * 89) * s * 0.6;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.camera.lookAt(this.look);

    // boostPower already eases in and out, so the FOV kick can follow it closely
    this.fovKick += (k.boostPower - this.fovKick) * Math.min(1, dt * 8);
    const baseFov = portrait ? 78 : 68;
    const fov = baseFov + speedRatio * 8 + this.fovKick * 10;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
