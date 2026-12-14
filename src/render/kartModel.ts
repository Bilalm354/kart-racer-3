import {
  BoxGeometry, CanvasTexture, Float32BufferAttribute, CircleGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Group,
  IcosahedronGeometry, Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry,
  TorusGeometry, AdditiveBlending,
} from 'three';
import type { KartState } from '../sim/kartPhysics';
import { forwardSpeed } from '../sim/kartPhysics';

export interface KartColors {
  /** Chassis and helmet */
  body: number;
  /** Trim, driver suit and helmet stripes */
  accent: number;
}

export const KART_COLORS: KartColors[] = [
  { body: 0xff4d4d, accent: 0xffd23f },
  { body: 0x3d8bff, accent: 0xffffff },
  { body: 0x36c275, accent: 0x1f2a44 },
  { body: 0xb05cff, accent: 0x5ef0ff },
];

/**
 * Most a wheel may visibly turn in one frame. A real top-speed spin is ~1.8
 * rad a frame, close to a whole number of the tyre's 10 faces, so it looked
 * frozen or even backwards (wagon-wheel effect). Below half a face (0.31
 * rad) the eye reads the direction; the blur disc sells the speed.
 */
const MAX_SPIN_STEP = 0.24;
/** Speeds (m/s) between which the blur disc fades in. */
const BLUR_FROM = 12;
const BLUR_FULL = 26;

let blurTexture: CanvasTexture | null = null;
/** Streaky motion-blur disc for fast wheels, drawn once and shared. */
function wheelBlurTexture(): CanvasTexture {
  if (blurTexture) return blurTexture;
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const mid = n / 2;
  g.lineCap = 'round';
  // Arcs at a few radii: smeared spokes and tread
  const arcs: [number, number, number, number, string][] = [
    // radius, width, start, length, colour
    [0.2, 0.12, 0.3, 1.9, 'rgba(235,235,242,0.9)'],
    [0.2, 0.12, 3.4, 1.9, 'rgba(235,235,242,0.9)'],
    [0.36, 0.06, 1.2, 2.4, 'rgba(210,210,220,0.55)'],
    [0.36, 0.06, 4.4, 1.6, 'rgba(210,210,220,0.55)'],
    [0.46, 0.07, 0.0, 2.2, 'rgba(70,70,80,0.7)'],
    [0.46, 0.07, 2.9, 2.6, 'rgba(70,70,80,0.7)'],
  ];
  for (const [r, w, a0, len, col] of arcs) {
    g.strokeStyle = col;
    g.lineWidth = w * n;
    g.beginPath();
    g.arc(mid, mid, r * n, a0, a0 + len);
    g.stroke();
  }
  blurTexture = new CanvasTexture(c);
  return blurTexture;
}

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
  private readonly wheels: { g: Group; r: number; spin: number }[] = [];
  private readonly blurMat: MeshBasicMaterial;
  private readonly blurOpacity: number;
  private readonly frontPivots: Group[] = [];
  private readonly flames: Mesh[] = [];
  private readonly flameMat: MeshBasicMaterial;
  private readonly materials: Material[] = [];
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
    const tireMat = mat(0xffffff);
    tireMat.vertexColors = true;
    const hubMat = mat(0xd9d9e0);
    const skinMat = mat(0xffc9a3);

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
    // Full-face helmet in the kart's colour: wrap-around visor, chin bar,
    // twin accent stripes from brow to nape
    const head = new Group();
    head.position.set(0, 1.45, -0.18);
    this.body.add(head);
    const part = (m: Mesh, x = 0, y = 0, z = 0) => add(m, x, y, z, head);
    const R = 0.34;
    const domeScale = { y: 0.96, z: 1.08 };
    const dome = part(new Mesh(new SphereGeometry(R, 14, 10), bodyMat));
    dome.scale.set(1, domeScale.y, domeScale.z);
    const visorMat = mat(0x1c2b4d);
    visorMat.metalness = 0.15;
    visorMat.roughness = 0.2;
    // A band of a slightly larger sphere facing +Z (phi = pi/2 is +Z)
    const visorWidth = 2.3;
    part(new Mesh(new SphereGeometry(R * 1.1, 14, 8, Math.PI / 2 - visorWidth / 2, visorWidth, Math.PI / 2 - 0.3, 0.46), visorMat), 0, 0.02, 0);
    part(new Mesh(new BoxGeometry(0.4, 0.12, 0.14), accentMat), 0, -0.18, 0.25); // chin bar
    for (const side of [-1, 1]) {
      // A thin band of the dome sphere, turned to run front to back over the top
      const x = side * 0.1;
      const t0 = Math.acos(-x / R);
      const half = 0.03 / R;
      const brow = Math.PI - Math.acos(0.45); // stops above the visor
      const nape = Math.PI * 2 - Math.acos(0.3);
      const g = new SphereGeometry(R * 1.03, 14, 1, brow, nape - brow, t0 - half, 2 * half);
      g.rotateZ(Math.PI / 2);
      part(new Mesh(g, accentMat)).scale.set(1, domeScale.y, domeScale.z);
    }

    // Wheels
    const makeWheel = (radius: number, width: number) => {
      const g = new Group();
      const tireGeo = new CylinderGeometry(radius, radius, width, 10).toNonIndexed();
      tireGeo.rotateZ(Math.PI / 2);
      // Alternating tread blocks so the spin is readable from behind
      const pos = tireGeo.getAttribute('position');
      const colors = new Float32Array(pos.count * 3);
      for (let t = 0; t < pos.count; t += 3) {
        let y = 0, z = 0;
        for (let k = 0; k < 3; k++) { y += pos.getY(t + k) / 3; z += pos.getZ(t + k) / 3; }
        const onTread = Math.hypot(y, z) > radius * 0.8;
        // face centres sit on whole multiples of pi/5 after the rotation
        const face = Math.round((Math.atan2(z, y) + Math.PI * 2) / (Math.PI / 5));
        const c = onTread && face % 2 === 0 ? 0.2 : 0.07;
        for (let k = 0; k < 3; k++) colors.set([c, c, c * 1.1], (t + k) * 3);
      }
      tireGeo.setAttribute('color', new Float32BufferAttribute(colors, 3));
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
    this.blurOpacity = ghost ? 0.3 : 0.85;
    this.blurMat = new MeshBasicMaterial({
      map: wheelBlurTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: DoubleSide,
    });
    this.materials.push(this.blurMat);
    for (const w of layout) {
      const { g } = makeWheel(w.r, w.w);
      // Blur disc on the outer face; it spins with the wheel
      const side = Math.sign(w.x);
      const discGeo = new CircleGeometry(w.r * 1.02, 16);
      discGeo.rotateY(side * Math.PI / 2);
      const disc = new Mesh(discGeo, this.blurMat);
      disc.position.x = side * (w.w / 2 + 0.02);
      disc.visible = false;
      g.add(disc);
      const pivot = new Group();
      pivot.position.set(w.x, w.r, w.z);
      pivot.add(g);
      this.body.add(pivot);
      this.wheels.push({ g, r: w.r, spin: 0 });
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
    for (const w of this.wheels) {
      const step = (speed / w.r) * dt;
      w.spin += Math.max(-MAX_SPIN_STEP, Math.min(MAX_SPIN_STEP, step));
      w.g.rotation.x = w.spin % (Math.PI * 2);
    }
    const blur = Math.max(0, Math.min(1, (Math.abs(speed) - BLUR_FROM) / (BLUR_FULL - BLUR_FROM)));
    this.blurMat.opacity = blur * this.blurOpacity;
    for (const w of this.wheels) w.g.children[2]!.visible = blur > 0;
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
