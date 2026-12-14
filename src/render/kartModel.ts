import {
  BoxGeometry, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, Material, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, TorusGeometry, AdditiveBlending,
} from 'three';
import type { KartState } from '../sim/kartPhysics';
import { forwardSpeed } from '../sim/kartPhysics';

export interface KartColors {
  body: number;
  accent: number;
  helmet: number;
}

export const KART_COLORS: KartColors[] = [
  { body: 0xff4d4d, accent: 0xffd23f, helmet: 0xffffff },
  { body: 0x3d8bff, accent: 0xffffff, helmet: 0xffd23f },
  { body: 0x36c275, accent: 0x1f2a44, helmet: 0xff8a3d },
  { body: 0xb05cff, accent: 0x5ef0ff, helmet: 0xffffff },
];

/**
 * A chunky low-poly kart and driver made from primitives: no assets to load.
 * Faces +Z. The root is placed at the physics position; `body` takes the
 * hop, lean and drift angle so the physics pose stays simple.
 */
export class KartModel {
  readonly root = new Group();
  readonly body = new Group();
  readonly exhausts: { x: number; y: number; z: number }[] = [];
  readonly rearWheels: { x: number; z: number }[] = [];
  private readonly wheels: Mesh[] = [];
  private readonly frontPivots: Group[] = [];
  private readonly flames: Mesh[] = [];
  private readonly flameMat: MeshBasicMaterial;
  private readonly materials: Material[] = [];
  private wheelSpin = 0;
  private visualDrift = 0;
  private lean = 0;

  constructor(colors: KartColors, ghost = false) {
    const mat = (color: number) => {
      const m = new MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.55,
        metalness: 0.05,
        transparent: ghost,
        opacity: ghost ? 0.35 : 1,
        depthWrite: !ghost,
      });
      this.materials.push(m);
      return m;
    };
    const bodyMat = mat(colors.body);
    const accentMat = mat(colors.accent);
    const darkMat = mat(0x22252d);
    const tireMat = mat(0x1a1a1f);
    const hubMat = mat(0xd9d9e0);
    const skinMat = mat(0xffc9a3);
    const helmetMat = mat(colors.helmet);

    const add = (m: Mesh, x: number, y: number, z: number, parent: Group = this.body) => {
      m.position.set(x, y, z);
      m.castShadow = !ghost;
      parent.add(m);
      return m;
    };

    // Chassis
    add(new Mesh(new BoxGeometry(1.25, 0.32, 2.0), bodyMat), 0, 0.42, 0);
    const nose = add(new Mesh(new BoxGeometry(1.0, 0.26, 0.7), bodyMat), 0, 0.42, 1.25);
    nose.rotation.x = 0.18;
    add(new Mesh(new BoxGeometry(1.5, 0.14, 0.3), accentMat), 0, 0.33, 1.55); // front bumper
    // Side pods
    for (const side of [-1, 1]) {
      add(new Mesh(new BoxGeometry(0.3, 0.3, 1.0), accentMat), side * 0.74, 0.42, -0.05);
    }
    // Seat + engine block
    add(new Mesh(new BoxGeometry(0.75, 0.55, 0.3), darkMat), 0, 0.78, -0.55);
    add(new Mesh(new BoxGeometry(0.8, 0.4, 0.55), darkMat), 0, 0.65, -0.95);
    // Spoiler
    for (const side of [-1, 1]) add(new Mesh(new BoxGeometry(0.08, 0.45, 0.08), darkMat), side * 0.45, 0.95, -1.1);
    add(new Mesh(new BoxGeometry(1.4, 0.08, 0.4), accentMat), 0, 1.2, -1.15);
    // Exhausts
    const pipeGeo = new CylinderGeometry(0.09, 0.11, 0.5, 6);
    pipeGeo.rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      add(new Mesh(pipeGeo, hubMat), side * 0.25, 0.62, -1.3);
      this.exhausts.push({ x: side * 0.25, y: 0.62, z: -1.55 });
    }
    // Steering wheel
    const wheel = add(new Mesh(new TorusGeometry(0.16, 0.035, 4, 10), darkMat), 0, 0.92, 0.35);
    wheel.rotation.x = -0.9;

    // Driver
    add(new Mesh(new CylinderGeometry(0.26, 0.32, 0.6, 7), accentMat), 0, 0.95, -0.2);
    for (const side of [-1, 1]) {
      const arm = add(new Mesh(new BoxGeometry(0.12, 0.12, 0.5), accentMat), side * 0.25, 0.98, 0.1);
      arm.rotation.x = 0.5;
      add(new Mesh(new IcosahedronGeometry(0.08, 0), skinMat), side * 0.17, 0.92, 0.33);
    }
    add(new Mesh(new IcosahedronGeometry(0.34, 1), helmetMat), 0, 1.45, -0.18);
    add(new Mesh(new BoxGeometry(0.46, 0.16, 0.2), darkMat), 0, 1.47, 0.08); // visor
    add(new Mesh(new BoxGeometry(0.08, 0.12, 0.5), bodyMat), 0, 1.75, -0.2); // helmet stripe

    // Wheels
    const makeWheel = (radius: number, width: number) => {
      const g = new Group();
      const tireGeo = new CylinderGeometry(radius, radius, width, 10);
      tireGeo.rotateZ(Math.PI / 2);
      const tire = new Mesh(tireGeo, tireMat);
      tire.castShadow = !ghost;
      const hubGeo = new CylinderGeometry(radius * 0.45, radius * 0.45, width + 0.02, 6);
      hubGeo.rotateZ(Math.PI / 2);
      const hub = new Mesh(hubGeo, hubMat);
      g.add(tire, hub);
      return { g, tire };
    };
    const layout = [
      { x: -0.78, z: 0.85, r: 0.3, w: 0.32, front: true },
      { x: 0.78, z: 0.85, r: 0.3, w: 0.32, front: true },
      { x: -0.82, z: -0.85, r: 0.38, w: 0.42, front: false },
      { x: 0.82, z: -0.85, r: 0.38, w: 0.42, front: false },
    ];
    for (const w of layout) {
      const { g } = makeWheel(w.r, w.w);
      const pivot = new Group();
      pivot.position.set(w.x, w.r, w.z);
      pivot.add(g);
      this.body.add(pivot);
      this.wheels.push(g.children[0] as Mesh, g.children[1] as Mesh);
      if (w.front) this.frontPivots.push(pivot);
      else this.rearWheels.push({ x: w.x, z: w.z });
    }

    // Boost flames
    this.flameMat = new MeshBasicMaterial({
      color: 0xffa23a,
      transparent: true,
      opacity: 0.9,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const flameGeo = new ConeGeometry(0.16, 0.9, 6);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.45);
    for (const e of this.exhausts) {
      const f = new Mesh(flameGeo, this.flameMat);
      f.position.set(e.x, e.y, e.z + 0.2);
      f.visible = false;
      this.body.add(f);
      this.flames.push(f);
    }

    this.root.add(this.body);
  }

  /** Pose the model from the (interpolated) simulation state. */
  update(s: KartState, dt: number, time: number) {
    const speed = forwardSpeed(s);
    // Wheel spin and front wheel steering
    this.wheelSpin += (speed / 0.34) * dt;
    for (const w of this.wheels) w.rotation.x = this.wheelSpin;
    for (const p of this.frontPivots) p.rotation.y = -s.steer * 0.45;

    // Body: drift angle, lean into turns and the hop
    // Visual slide on top of the physics slip: a little wider when the
    // drift is pulled tight, so tight and loose drifts read differently.
    const into = Math.max(-1, Math.min(1, s.steer * s.driftDir));
    const targetDrift = s.driftDir * (0.14 + 0.08 * into);
    this.visualDrift += (targetDrift - this.visualDrift) * Math.min(1, dt * 8);
    const targetLean = s.driftDir !== 0 ? s.driftDir * 0.12 : s.steer * Math.min(1, Math.abs(speed) / 25) * 0.08;
    this.lean += (targetLean - this.lean) * Math.min(1, dt * 10);
    const hopPhase = s.hopTime > 0 ? Math.sin((1 - s.hopTime / 0.28) * Math.PI) : 0;
    this.body.position.y = hopPhase * 0.45;
    this.body.rotation.set(-hopPhase * 0.08, -this.visualDrift, this.lean, 'YXZ');

    // Flames
    const boosting = s.boostPower > 0.05;
    for (const f of this.flames) {
      f.visible = boosting;
      if (boosting) {
        const flicker = 0.75 + Math.sin(time * 60 + f.position.x * 10) * 0.25;
        const p = s.boostPower;
        f.scale.set(0.6 + 0.4 * p, 0.6 + 0.4 * p, flicker * p * (1 + Math.min(1, s.boostTime)));
      }
    }
    // x2 / x3 item combos burn pink / purple; otherwise long boosts run blue
    this.flameMat.color.setHex(
      s.boostStrength > 1.3 ? 0xb57bff : s.boostStrength > 1.1 ? 0xff4fa3 : s.boostTime > 0.8 ? 0x7fd8ff : 0xffa23a,
    );

    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.y = s.yaw;
  }

  /** World offset of the visual drift angle, for effects that hang off the body. */
  get driftAngle(): number {
    return this.visualDrift;
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  dispose() {
    for (const m of this.materials) m.dispose();
  }
}
