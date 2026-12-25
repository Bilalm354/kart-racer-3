import {
  BoxGeometry, CanvasTexture, PlaneGeometry, type Material, Float32BufferAttribute, CircleGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Group,
  IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry,
  TorusGeometry, AdditiveBlending,
} from 'three';
import type { KartState } from '../sim/kartPhysics';
import { forwardSpeed } from '../sim/kartPhysics';
import { disposeObject3D } from './dispose';
import { canvasTexture } from '../track/buildTrack';

export interface KartColors {
  /** Chassis and helmet */
  body: number;
  /** Trim, driver suit and helmet stripes */
  accent: number;
}

/** Body + trim pairs. Append only: saved picks and live rooms send the index. */
export const KART_COLORS: KartColors[] = [
  { body: 0xff4d4d, accent: 0xffd23f },
  { body: 0x3d8bff, accent: 0xffffff },
  { body: 0x36c275, accent: 0x1f2a44 },
  { body: 0xb05cff, accent: 0x5ef0ff },
  { body: 0xff8a1f, accent: 0x1f2a44 },
  { body: 0xff5fa8, accent: 0xffffff },
  { body: 0x1f2a44, accent: 0xffd23f },
  { body: 0xa6e22e, accent: 0x1a1a1a },
  { body: 0x14b8b0, accent: 0xfffaf0 },
  { body: 0xf4f1ea, accent: 0xff4d4d },
];

/** A kart colour's body as CSS (name tags, the Garage button, live lobby swatches). */
export const kartCss = (i: number) => `#${(KART_COLORS[i]?.body ?? 0xffffff).toString(16).padStart(6, '0')}`;

export const LIVERIES = ['none', 'stripes', 'flames'] as const;
export type Livery = (typeof LIVERIES)[number];

/** Looks only, the player's own kart: paint design on the bodywork, a race number (null = none) and a name plate on the back (null = none). */
export interface KartLook {
  livery: Livery;
  number: number | null;
  plate?: string | null;
}

/** Another phone's look as the room sent it, made safe to draw (an unknown livery draws plain). */
export function lookFrom(l: { livery: string; number: number | null; plate: string | null } | null | undefined): KartLook | null {
  if (!l) return null;
  const livery = (LIVERIES as readonly string[]).includes(l.livery) ? (l.livery as Livery) : 'none';
  const number = Number.isInteger(l.number) && l.number! >= 1 && l.number! <= 99 ? l.number : null;
  return { livery, number, plate: l.plate || null };
}

/** The name plate: a number-plate style board, the name shrunk to fit. */
function plateTexture(name: string): CanvasTexture {
  return canvasTex(256, 64, (g) => {
    g.fillStyle = '#ffd23f';
    g.beginPath();
    g.roundRect(2, 2, 252, 60, 10);
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#1f2a44';
    g.stroke();
    g.fillStyle = '#1f2a44';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 46;
    const text = name.toUpperCase();
    g.font = `900 ${size}px system-ui, sans-serif`;
    while (size > 14 && g.measureText(text).width > 228) {
      size -= 2;
      g.font = `900 ${size}px system-ui, sans-serif`;
    }
    g.fillText(text, 128, 34);
  });
}

const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  // mips built on the CPU: some phone GPUs make black mips for sRGB canvases
  return canvasTexture(c);
}

/** A white roundel with the number, centred at (x, y), radius r; flip = drawn upside down. */
function roundel(g: CanvasRenderingContext2D, n: number, x: number, y: number, r: number, flip: boolean) {
  g.save();
  g.translate(x, y);
  if (flip) g.rotate(Math.PI);
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#1f2a44';
  g.lineWidth = r * 0.12;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#1f2a44';
  g.font = `900 ${Math.round(r * (n > 9 ? 1.05 : 1.3))}px Nunito, system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 0, r * 0.08);
  g.restore();
}

/**
 * Top-face paint for the chassis or nose. On a box's top face the canvas top is the
 * kart's rear and its left is the kart's right. The nose number is drawn upright so it
 * reads from the front (the setup preview); from the chase camera the driver hides it.
 */
function topPaint(w: number, h: number, colors: KartColors, look: KartLook, nose: boolean): CanvasTexture {
  return canvasTex(w, h, (g) => {
    g.fillStyle = css(colors.body);
    g.fillRect(0, 0, w, h);
    if (look.livery === 'stripes') {
      g.fillStyle = css(colors.accent);
      g.fillRect(w * 0.3, 0, w * 0.13, h);
      g.fillRect(w * 0.57, 0, w * 0.13, h);
    } else if (look.livery === 'flames') {
      // flames lick back from the front (canvas bottom) towards the rear (top)
      const tongues = 5;
      const reach = nose ? h * 1.1 : h * 0.55;
      const base = h;
      for (const [col, scale] of [['#ff7a1a', 1], [css(colors.accent), 0.62]] as const) {
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(0, base);
        for (let i = 0; i < tongues; i++) {
          const x0 = (i / tongues) * w;
          const x1 = ((i + 1) / tongues) * w;
          const tip = reach * scale * (i % 2 ? 0.75 : 1);
          g.quadraticCurveTo(x0 + (x1 - x0) * 0.1, base - tip * 0.6, x0 + (x1 - x0) * 0.6, base - tip);
          g.quadraticCurveTo(x0 + (x1 - x0) * 0.55, base - tip * 0.35, x1, base - reach * 0.12 * scale);
        }
        g.lineTo(w, base);
        g.closePath();
        g.fill();
      }
    }
    if (nose && look.number !== null) roundel(g, look.number, w / 2, h * 0.52, h * 0.36, false);
  });
}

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
export function wheelBlurTexture(): CanvasTexture {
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
  blurTexture.userData.shared = true;
  return blurTexture;
}

/** What the game needs of a drawn kart: a full `KartModel`, or one of a Rampage's crowd (`crowdKarts.ts`). */
export interface KartView {
  readonly root: Group;
  readonly exhausts: readonly { x: number; y: number; z: number }[];
  readonly rearWheels: readonly { x: number; z: number }[];
  readonly look: KartLook | null;
  /** body and trim paint */
  readonly colors: KartColors;
  /** offset of the visual drift angle, for effects that hang off the body */
  readonly driftAngle: number;
  update(s: KartState, dt: number, time: number): void;
  setVisible(v: boolean): void;
  /** 1 = solid, 0 = gone: a live rival who drops out fades away (full models only) */
  setFade?(f: number): void;
  dispose(): void;
}

/** How far a wheel of radius `r` visibly turns this frame. */
export const wheelStep = (speed: number, r: number, dt: number): number =>
  Math.max(-MAX_SPIN_STEP, Math.min(MAX_SPIN_STEP, (speed / r) * dt));

/** 0..1: how blurred the wheels look at this speed. */
export const wheelBlur = (speed: number): number => Math.max(0, Math.min(1, (Math.abs(speed) - BLUR_FROM) / (BLUR_FULL - BLUR_FROM)));

/** Front wheels' turn for a steering input, radians. */
export const steerAngle = (steer: number): number => -steer * 0.45;

/** Drift angle, lean into turns and the hop, eased: what `body` does on top of the physics pose. */
export class BodyPose {
  drift = 0;
  private lean = 0;

  apply(body: Group, s: KartState, dt: number) {
    // Visual slide on top of the physics slip: a little wider when the
    // drift is pulled tight, so tight and loose drifts read differently.
    const into = Math.max(-1, Math.min(1, s.steer * s.driftDir));
    const targetDrift = s.driftDir * (0.14 + 0.08 * into);
    this.drift += (targetDrift - this.drift) * Math.min(1, dt * 8);
    const targetLean = s.driftDir !== 0 ? s.driftDir * 0.12 : s.steer * Math.min(1, Math.abs(forwardSpeed(s)) / 25) * 0.08;
    this.lean += (targetLean - this.lean) * Math.min(1, dt * 10);
    const hopPhase = s.hopTime > 0 ? Math.sin((1 - s.hopTime / 0.28) * Math.PI) : 0;
    body.position.y = hopPhase * 0.45;
    body.rotation.set(-hopPhase * 0.08, -this.drift, this.lean, 'YXZ');
  }
}

/**
 * A chunky low-poly kart and driver made from primitives: no assets to load.
 * Faces +Z. The root is placed at the physics position; `body` takes the
 * hop, lean and drift angle so the physics pose stays simple.
 */
export class KartModel implements KartView {
  readonly root = new Group();
  readonly body = new Group();
  readonly exhausts: { x: number; y: number; z: number }[] = [];
  readonly rearWheels: { x: number; z: number }[] = [];
  readonly wheels: { g: Group; r: number; spin: number }[] = [];
  private readonly blurMat: MeshBasicMaterial;
  private readonly blurOpacity: number;
  private readonly frontPivots: Group[] = [];
  readonly flames: Mesh[] = [];
  private readonly flameMat: MeshBasicMaterial;
  private readonly pose = new BodyPose();

  constructor(readonly colors: KartColors, ghost = false, readonly look: KartLook | null = null) {
    const mat = (color: number) =>
      new MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: 0.55,
        metalness: 0.05,
        transparent: ghost,
        opacity: ghost ? 0.35 : 1,
        depthWrite: !ghost,
      });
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

    // Chassis, with the livery on the top faces (what the chase camera sees)
    const painted = look && !ghost && (look.livery !== 'none' || look.number !== null);
    const withTop = (w: number, h: number, nose: boolean): Material | Material[] => {
      if (!painted) return bodyMat;
      const top = mat(0xffffff);
      top.map = topPaint(w, h, colors, look, nose);
      // box faces: +x, -x, +y (top), -y, +z, -z
      return [bodyMat, bodyMat, top, bodyMat, bodyMat, bodyMat];
    };
    add(new Mesh(new BoxGeometry(1.25, 0.32, 2.0), withTop(160, 256, false)), 0, 0.42, 0);
    const nose = add(new Mesh(new BoxGeometry(1.0, 0.26, 0.7), withTop(256, 180, true)), 0, 0.42, 1.25);
    nose.rotation.x = 0.18;
    add(new Mesh(new BoxGeometry(1.5, 0.14, 0.3), accentMat), 0, 0.33, 1.55); // front bumper
    // Side pods
    for (const side of [-1, 1]) {
      add(new Mesh(new BoxGeometry(0.3, 0.3, 1.0), accentMat), side * 0.74, 0.42, -0.05);
    }
    // Race number on both side pods
    if (look && !ghost && look.number !== null) {
      const num = look.number;
      const numMat = new MeshBasicMaterial({ map: canvasTex(128, 128, (g) => roundel(g, num, 64, 64, 58, false)), transparent: true });
      for (const side of [-1, 1]) {
        const plane = new PlaneGeometry(0.26, 0.26);
        plane.rotateY((side * Math.PI) / 2);
        add(new Mesh(plane, numMat), side * 0.895, 0.42, -0.05).castShadow = false;
      }
    }
    // Name plate on the back, tucked under the engine and the exhausts, like a number plate
    const plate = look && !ghost ? look.plate?.trim() : '';
    if (plate) {
      add(new Mesh(new BoxGeometry(0.08, 0.16, 0.28), darkMat), 0, 0.38, -1.15); // bracket
      const geo = new PlaneGeometry(1.0, 0.25);
      geo.rotateY(Math.PI); // faces backwards, reads from behind
      const plateMat = new MeshBasicMaterial({ map: plateTexture(plate) });
      add(new Mesh(geo, plateMat), 0, 0.35, -1.3).castShadow = false;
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
    // F1-style helmet in the kart's colour: a tall dome, a narrow dark visor slot
    // with an accent brow above it, a small spoiler at the back of the crown and a
    // chin bar with two air vents
    const head = new Group();
    head.position.set(0, 1.45, -0.18);
    this.body.add(head);
    const part = (m: Mesh, x = 0, y = 0, z = 0) => add(m, x, y, z, head);
    const R = 0.34;
    const domeScale = { x: 0.94, y: 1.04, z: 1.08 };
    const dome = part(new Mesh(new SphereGeometry(R, 14, 10), bodyMat));
    dome.scale.set(domeScale.x, domeScale.y, domeScale.z);
    const visorMat = mat(0x141c30);
    visorMat.metalness = 0.3;
    visorMat.roughness = 0.15;
    // Bands of slightly larger spheres facing +Z (phi = pi/2 is +Z; theta from the top)
    const band = (width: number, t0: number, t1: number, m: MeshStandardMaterial, grow: number) => {
      const b = part(new Mesh(new SphereGeometry(R * grow, 16, 3, Math.PI / 2 - width / 2, width, t0, t1 - t0), m));
      b.scale.set(domeScale.x, domeScale.y, domeScale.z);
    };
    band(2.0, 1.33, 1.6, visorMat, 1.05); // the slot
    band(2.1, 1.22, 1.33, accentMat, 1.045); // brow above it
    // chin bar with vents
    part(new Mesh(new BoxGeometry(0.36, 0.13, 0.16), bodyMat), 0, -0.2, 0.26);
    for (const side of [-1, 1]) part(new Mesh(new BoxGeometry(0.07, 0.05, 0.02), darkMat), side * 0.07, -0.2, 0.345);
    // rear spoiler on the crown
    const spoiler = part(new Mesh(new BoxGeometry(0.3, 0.035, 0.12), accentMat), 0, 0.27, -0.22);
    spoiler.rotation.x = -0.35;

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
      w.spin += wheelStep(speed, w.r, dt);
      w.g.rotation.x = w.spin % (Math.PI * 2);
    }
    const blur = wheelBlur(speed);
    this.blurMat.opacity = blur * this.blurOpacity;
    for (const w of this.wheels) w.g.children[2]!.visible = blur > 0;
    for (const p of this.frontPivots) p.rotation.y = steerAngle(s.steer);

    this.pose.apply(this.body, s, dt);

    // Flames
    const boosting = s.boostPower > 0.05;
    for (const f of this.flames) {
      f.visible = boosting;
      if (boosting) {
        const flicker = 0.75 + Math.sin(time * 60 + f.position.x * 10) * 0.25;
        const p = s.boostPower;
        // a drift chain burns bigger
        const big = 1 + 0.35 * s.boostChain;
        f.scale.set((0.6 + 0.4 * p) * big, (0.6 + 0.4 * p) * big, flicker * p * (1 + Math.min(1, s.boostTime)) * big);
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
    return this.pose.drift;
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  setFade(f: number) {
    this.root.visible = f > 0;
    this.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const mats = (Array.isArray(o.material) ? o.material : [o.material]) as Material[];
      for (const m of mats) {
        // these two set their own opacity as they spin and burn
        if (m === this.blurMat || m === this.flameMat) continue;
        const base = (m.userData.solid ??= { opacity: m.opacity, transparent: m.transparent }) as { opacity: number; transparent: boolean };
        const transparent = base.transparent || f < 1;
        if (m.transparent !== transparent) {
          m.transparent = transparent;
          m.needsUpdate = true;
        }
        m.opacity = base.opacity * f;
      }
      const casts = (o.userData.casts ??= o.castShadow) as boolean;
      o.castShadow = casts && f > 0.5;
    });
  }

  dispose() {
    disposeObject3D(this.root);
  }
}
