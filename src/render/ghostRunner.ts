import { Vector3, type Camera, type Object3D } from 'three';
import { ghostPoseAt, type GhostLap, type GhostPose } from '../sim/ghost';
import { createKartState } from '../sim/kartPhysics';
import { KartModel, type KartColors } from './kartModel';

const TAG_POS = new Vector3();

/**
 * One see-through ghost kart replaying a recorded lap, with an optional name
 * tag floating over it (a leaderboard ghost says whose lap it is).
 */
export class GhostRunner {
  readonly model: KartModel;
  private readonly pose: GhostPose = { x: 0, y: 0, z: 0, yaw: 0, drift: 0 };
  private readonly view = createKartState();
  private tagName = '';

  constructor(colors: KartColors, private readonly tag: HTMLElement | null = null) {
    this.model = new KartModel(colors, true);
    this.model.setVisible(false);
  }

  get root(): Object3D {
    return this.model.root;
  }

  /** Where the ghost is `lapTime` seconds into its lap; hidden when `show` is false. */
  update(g: GhostLap | null, lapTime: number, show: boolean, dt: number, time: number) {
    const on = show && !!g && lapTime < g.lapMs / 1000 + 0.5;
    this.model.setVisible(on);
    if (!on || !g) return;
    const px = this.pose.x;
    const pz = this.pose.z;
    ghostPoseAt(g, lapTime, this.pose);
    const v = this.view;
    v.x = this.pose.x;
    v.y = this.pose.y;
    v.z = this.pose.z;
    v.yaw = this.pose.yaw;
    v.driftDir = this.pose.drift as -1 | 0 | 1;
    if (dt > 0) {
      v.vx = (v.x - px) / dt;
      v.vz = (v.z - pz) / dt;
    }
    this.model.update(v, dt, time);
  }

  /** Put the name tag over the ghost (hidden off screen, far away or with no name). */
  placeTag(name: string | null, camera: Camera, from: { x: number; z: number }) {
    const tag = this.tag;
    if (!tag) return;
    const v = this.view;
    if (!name || !this.model.root.visible) {
      tag.classList.add('hidden');
      return;
    }
    const p = TAG_POS.set(v.x, v.y + 1.7, v.z).project(camera);
    const far = Math.hypot(v.x - from.x, v.z - from.z) > 160;
    const visible = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1 && !far;
    if (name !== this.tagName) {
      this.tagName = name;
      tag.textContent = name;
    }
    tag.classList.toggle('hidden', !visible);
    if (visible) {
      const x = ((p.x + 1) / 2) * window.innerWidth;
      const y = ((1 - p.y) / 2) * window.innerHeight;
      tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
}
