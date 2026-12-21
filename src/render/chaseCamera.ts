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
  /** PROTOTYPE (takedownFx): extra degrees of field of view, set each frame */
  fovPunch = 0;
  private initialised = false;
  /** reduced motion: no shake, and the field of view barely changes with speed or boost */
  reduceMotion = false;
  /** 0 = chase, >0 = slow orbit for the title screen */
  orbit = 0;
  /** held: look back over the kart at whoever is behind */
  lookBack = false;
  private orbitAngle = 0;
  private wasBack = false;

  constructor() {
    this.camera = new PerspectiveCamera(70, 1, 0.3, 1800);
  }

  /** 0 = wide desktop view, 1 = portrait's high view; phones on their side sit between. */
  private lift = 0;

  resize(width: number, height: number) {
    this.camera.aspect = width / height;
    // a phone on its side: the low desktop view hides corners until late, so sit partway up
    this.lift = width < height ? 1 : height <= 500 ? 0.5 : 0;
    this.camera.updateProjectionMatrix();
  }

  addShake(amount: number) {
    if (this.reduceMotion) return;
    this.shake = Math.min(1, this.shake + amount);
  }

  snap() {
    this.initialised = false;
  }

  update(k: KartState, dt: number, time: number) {
    const portrait = this.camera.aspect < 1;
    const mix = (wide: number, tall: number) => wide + (tall - wide) * this.lift;
    const speed = forwardSpeed(k);
    const speedRatio = Math.min(1.5, Math.max(0, speed / TUNING.maxSpeed));

    // Heading follows the kart with lag; while drifting it trails more.
    let diff = k.yaw - this.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const yawFollow = k.driftDir !== 0 ? 3.2 : 6;
    this.yaw += diff * Math.min(1, dt * yawFollow);
    if (!this.initialised) this.yaw = k.yaw;

    // Portrait screens are tall and narrow: sit higher and look further down
    // the road, so the extra height shows track rather than sky.
    let distance = mix(6.4, 7.4) + speedRatio * 1.4;
    let height = mix(2.7, 4.6) + speedRatio * 0.3;
    const lookAhead = mix(3, 9);
    const lookHeight = mix(1.1, 0);
    let angle = this.yaw;
    const back = this.lookBack && this.orbit === 0;
    if (back) {
      // swing round in front of the kart, looking back down the road
      angle = this.yaw + Math.PI;
      distance = mix(5.6, 6.6);
    }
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
    const ahead = this.orbit > 0 ? 3 : back ? -lookAhead - 4 : lookAhead;
    const lookTarget = new Vector3(
      k.x + Math.sin(this.yaw) * ahead,
      // on the title screen aim above the kart so it sits low in the frame, under the menu
      k.y + (this.orbit > 0 ? (portrait ? 5.5 : 3.4) : lookHeight),
      k.z + Math.cos(this.yaw) * ahead,
    );
    // snap when the view flips, so it cuts rather than sweeping through the kart
    if (back !== this.wasBack) {
      this.wasBack = back;
      this.initialised = false;
    }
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
    const motion = this.reduceMotion ? 0.25 : 1;
    const fov = baseFov + (speedRatio * 8 + this.fovKick * 10 + this.fovPunch) * motion;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
