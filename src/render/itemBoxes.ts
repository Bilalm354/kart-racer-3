import {
  BoxGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Object3D, OctahedronGeometry,
} from 'three';
import type { ItemBox } from '../sim/items';

const RAINBOW = [0xff5a5f, 0xffb020, 0xffe14d, 0x4cd97b, 0x4ab3ff, 0xb57bff].map((c) => new Color(c));

/**
 * Boost boxes: a translucent, colour-cycling cube with a bright gem inside,
 * spinning and bobbing so they read from far away. Two instanced meshes for
 * every box on the track. A taken box shrinks away and pops back in.
 */
export class ItemBoxView {
  readonly group = new Group();
  private readonly shell: InstancedMesh;
  private readonly core: InstancedMesh;
  private readonly dummy = new Object3D();
  private readonly color = new Color();
  /** eased 0..1 visibility per box */
  private readonly shown: Float32Array;

  constructor(private readonly boxes: ItemBox[]) {
    const n = Math.max(1, boxes.length);
    const shellMat = new MeshStandardMaterial({
      color: 0xffffff, transparent: true, opacity: 0.82, roughness: 0.25, metalness: 0, emissive: 0x404040, depthWrite: false,
    });
    this.shell = new InstancedMesh(new BoxGeometry(1.9, 1.9, 1.9), shellMat, n);
    const coreMat = new MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd23f, emissiveIntensity: 1, roughness: 0.3 });
    this.core = new InstancedMesh(new OctahedronGeometry(0.62), coreMat, n);
    for (const m of [this.shell, this.core]) {
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.castShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.shown = new Float32Array(n).fill(1);
    this.shell.count = boxes.length;
    this.core.count = boxes.length;
    this.update(0, 0);
  }

  /** `cam`: camera position, so boxes it would pass through shrink out of the way */
  update(time: number, dt: number, cam?: { x: number; z: number }) {
    const d = this.dummy;
    const hidden = new Matrix4().makeScale(0, 0, 0);
    this.boxes.forEach((b, i) => {
      // pop back in quickly with a little overshoot; vanish at once when taken
      const target = b.respawn > 0 ? 0 : 1;
      let v = this.shown[i]!;
      v = target === 0 ? 0 : Math.min(1, v + dt * 4);
      this.shown[i] = v;
      if (v <= 0) {
        this.shell.setMatrixAt(i, hidden);
        this.core.setMatrixAt(i, hidden);
        return;
      }
      let pop = v < 1 ? Math.sin(v * Math.PI * 0.5) * (1 + 0.25 * Math.sin(v * Math.PI)) : 1;
      if (cam) {
        const near = Math.hypot(b.x - cam.x, b.z - cam.z);
        if (near < 5) pop *= Math.max(0, (near - 2) / 3);
        if (pop <= 0) {
          this.shell.setMatrixAt(i, hidden);
          this.core.setMatrixAt(i, hidden);
          return;
        }
      }
      const phase = i * 0.7;
      d.position.set(b.x, 1.45 + Math.sin(time * 2.4 + phase) * 0.2, b.z);
      d.rotation.set(0.5, time * 1.6 + phase, 0.4);
      d.scale.setScalar(pop);
      d.updateMatrix();
      this.shell.setMatrixAt(i, d.matrix);
      d.rotation.set(0, -time * 2.5 + phase, 0);
      d.scale.setScalar(pop * (1 + Math.sin(time * 6 + phase) * 0.08));
      d.updateMatrix();
      this.core.setMatrixAt(i, d.matrix);
      // each box slowly cycles through the rainbow
      const t = (time * 0.6 + i * 0.37) % RAINBOW.length;
      const a = RAINBOW[Math.floor(t)]!;
      const c = RAINBOW[(Math.floor(t) + 1) % RAINBOW.length]!;
      this.color.copy(a).lerp(c, t - Math.floor(t));
      this.shell.setColorAt(i, this.color);
    });
    this.shell.instanceMatrix.needsUpdate = true;
    this.core.instanceMatrix.needsUpdate = true;
    if (this.shell.instanceColor) this.shell.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.shell.geometry.dispose();
    this.core.geometry.dispose();
    (this.shell.material as MeshStandardMaterial).dispose();
    (this.core.material as MeshStandardMaterial).dispose();
  }
}
