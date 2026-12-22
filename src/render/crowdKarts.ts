import {
  AdditiveBlending, type BufferGeometry, CircleGeometry, Color, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Frustum,
  Group, InstancedMesh, type Material, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, type PerspectiveCamera, Quaternion,
  Sphere, Vector3, Euler,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createKartState, forwardSpeed, type KartState } from '../sim/kartPhysics';
import { disposeObject3D } from './dispose';
import {
  BodyPose, KartModel, steerAngle, wheelBlur, wheelBlurTexture, wheelStep, type KartColors, type KartView,
} from './kartModel';

export const CROWD = {
  /** karts further than this from the camera (m) aren't drawn: a few pixels in the fog */
  drawDistance: 450,
  /** ...and beyond this the wheels stop blurring, and flames aren't drawn */
  detailDistance: 120,
  /** a kart's bounding sphere, with room for its shadow and a tumble */
  radius: 5,
} as const;

/** The same flames as `KartModel.update` (a locked look, so it keeps its own copy): x2 / x3 item combos burn pink / purple; otherwise long boosts run blue. */
const flameColor = (s: KartState): number =>
  s.boostStrength > 1.3 ? 0xb57bff : s.boostStrength > 1.1 ? 0xff4fa3 : s.boostTime > 0.8 ? 0x7fd8ff : 0xffa23a;

/** ...and the same flicker, for the flame at `x` across the kart. */
function flameScale(s: KartState, x: number, time: number, out: Vector3): Vector3 {
  const flicker = 0.75 + Math.sin(time * 60 + x * 10) * 0.25;
  const p = s.boostPower;
  const big = 1 + 0.35 * s.boostChain;
  return out.set((0.6 + 0.4 * p) * big, (0.6 + 0.4 * p) * big, flicker * p * (1 + Math.min(1, s.boostTime)) * big);
}

/** One kart of the crowd: just its pose. The crowd draws it. */
class CrowdKart implements KartView {
  readonly root = new Group();
  readonly body = new Group();
  readonly look = null;
  /** a copy of what `update` was last given, for the flames and wheels */
  readonly state: KartState = createKartState();
  /** turn of the front and rear wheels */
  readonly spin = [0, 0];
  private readonly pose = new BodyPose();

  constructor(readonly paint: number, private readonly parts: KartParts, readonly colors: KartColors) {
    this.root.add(this.body);
  }

  get exhausts() {
    return this.parts.exhausts;
  }

  get rearWheels() {
    return this.parts.rearWheels;
  }

  get driftAngle() {
    return this.pose.drift;
  }

  update(s: KartState, dt: number) {
    Object.assign(this.state, s);
    const speed = forwardSpeed(s);
    this.parts.radii.forEach((r, i) => {
      this.spin[i] = (this.spin[i]! + wheelStep(speed, r, dt)) % (Math.PI * 2);
    });
    this.pose.apply(this.body, s, dt);
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.y = s.yaw;
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  /** everything on the GPU belongs to the crowd */
  dispose() {}
}

interface KartParts {
  exhausts: { x: number; y: number; z: number }[];
  rearWheels: { x: number; z: number }[];
  wheels: { x: number; y: number; z: number; /** 0 front, 1 rear */ axle: number }[];
  /** wheel radius per axle */
  radii: number[];
  wheelGeo: BufferGeometry[];
  discGeo: BufferGeometry[];
  flameGeo: BufferGeometry;
}

/** Meshes merged into one geometry, each one's colour baked into its vertices. */
function bake(meshes: Mesh[]): BufferGeometry {
  const geos = meshes.map((m) => {
    const src = m.geometry as BufferGeometry;
    const g = src.index ? src.toNonIndexed() : src.clone();
    g.applyMatrix4(m.matrixWorld);
    const paint = (m.material as MeshStandardMaterial).color;
    const own = g.getAttribute('color');
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c[i * 3] = paint.r * (own ? own.getX(i) : 1);
      c[i * 3 + 1] = paint.g * (own ? own.getY(i) : 1);
      c[i * 3 + 2] = paint.b * (own ? own.getZ(i) : 1);
    }
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(geos)!;
  for (const g of geos) g.dispose();
  return merged;
}

/** The body of a kart in these colours (no wheels or flames), merged from the real model. */
function bakeBody(model: KartModel): BufferGeometry {
  const skip = new Set<unknown>([...model.wheels.map((w) => w.g.parent), ...model.flames]);
  const meshes: Mesh[] = [];
  model.root.updateMatrixWorld(true);
  for (const child of model.body.children) {
    if (!skip.has(child)) child.traverse((o) => { if (o instanceof Mesh) meshes.push(o); });
  }
  return bake(meshes);
}

function bakeParts(model: KartModel): KartParts {
  model.root.updateMatrixWorld(true);
  const wheels = model.wheels.map((w) => {
    const p = w.g.parent!.position;
    return { x: p.x, y: p.y, z: p.z, axle: p.z > 0 ? 0 : 1 };
  });
  const axles = [0, 1].map((a) => model.wheels[wheels.findIndex((w) => w.axle === a)]!);
  const centred = (w: KartModel['wheels'][number]) => {
    // tyre and hub about the wheel's own centre
    const [tyre, hub] = w.g.children as [Mesh, Mesh];
    const at = w.g.parent!.position;
    const g = bake([tyre, hub]);
    return g.translate(-at.x, -at.y, -at.z);
  };
  return {
    exhausts: model.exhausts,
    rearWheels: model.rearWheels,
    wheels,
    radii: axles.map((w) => w.r),
    wheelGeo: axles.map(centred),
    // a blur disc on both faces: the inner one hides behind the kart
    discGeo: axles.map((w) => {
      const x = Math.abs((w.g.children[2] as Mesh).position.x);
      const faces = [-1, 1].map((side) => new CircleGeometry(w.r * 1.02, 16).rotateY((side * Math.PI) / 2).translate(side * x, 0, 0));
      const g = mergeGeometries(faces)!;
      for (const f of faces) f.dispose();
      return g;
    }),
    flameGeo: model.flames[0]!.geometry.clone(),
  };
}

/**
 * A Rampage's CPU karts, all drawn together: instanced meshes made from the
 * real `KartModel` (one per colour pair for the bodies, then wheels, wheel
 * blur and flames), about 25 draw calls for 127 karts instead of 5000. Only
 * the karts in view are sent, so a lap's worth of them costs a phone little.
 */
export class CrowdKarts {
  readonly group = new Group();
  private readonly karts: CrowdKart[] = [];
  private readonly paints: KartColors[] = [];
  private parts: KartParts | null = null;
  private readonly bodyGeos: BufferGeometry[] = [];
  private bodies: InstancedMesh[] = [];
  private wheels: InstancedMesh[] = [];
  private discs: InstancedMesh[] = [];
  private flames!: InstancedMesh;

  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere(new Vector3(), CROWD.radius);
  private readonly m = new Matrix4();
  private readonly kart = new Matrix4();
  private readonly pos = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);
  private readonly one = new Vector3(1, 1, 1);
  private readonly q = new Quaternion();
  private readonly turn = new Euler(0, 0, 0, 'YXZ');
  private readonly color = new Color();

  /** Another kart; call `build` once they're all in. */
  add(colors: KartColors): KartView {
    let paint = this.paints.indexOf(colors);
    if (paint < 0) {
      paint = this.paints.push(colors) - 1;
      const model = new KartModel(colors);
      this.bodyGeos.push(bakeBody(model));
      this.parts ??= bakeParts(model);
      model.dispose();
    }
    const k = new CrowdKart(paint, this.parts!, colors);
    this.karts.push(k);
    return k;
  }

  build() {
    const parts = this.parts;
    if (!parts) return;
    const make = (geo: BufferGeometry, mat: Material, max: number, shadow: boolean) => {
      const mesh = new InstancedMesh(geo, mat, max);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = shadow;
      mesh.frustumCulled = false; // culled kart by kart in `sync`
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    const n = this.karts.length;
    const solid = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.55, metalness: 0.05 });
    this.bodies = this.bodyGeos.map((g, i) => make(g, solid, this.karts.filter((k) => k.paint === i).length, true));
    this.wheels = parts.wheelGeo.map((g) => make(g, solid, n * 2, true));
    const blur = new MeshBasicMaterial({ map: wheelBlurTexture(), transparent: true, opacity: 0.85, depthWrite: false, side: DoubleSide });
    this.discs = parts.discGeo.map((g) => make(g, blur, n * 2, false));
    const fire = new MeshBasicMaterial({ transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false });
    this.flames = make(parts.flameGeo, fire, n * parts.exhausts.length, false);
    this.flames.setColorAt(0, this.color.set(0xffffff));
  }

  /** Lay out this frame's instances: call once the karts are posed and the camera has moved. */
  sync(camera: PerspectiveCamera, time: number) {
    const parts = this.parts;
    if (!parts) return;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const all = [...this.bodies, ...this.wheels, ...this.discs, this.flames];
    for (const mesh of all) mesh.count = 0;
    const put = (mesh: InstancedMesh, at: Matrix4) => mesh.setMatrixAt(mesh.count++, at);

    for (const k of this.karts) {
      if (!k.root.visible) continue;
      const p = k.root.position;
      const away = Math.hypot(p.x - camera.position.x, p.z - camera.position.z);
      if (away > CROWD.drawDistance) continue;
      this.sphere.center.copy(p);
      if (!this.frustum.intersectsSphere(this.sphere)) continue;

      k.root.updateMatrix();
      k.body.updateMatrix();
      this.kart.multiplyMatrices(k.root.matrix, k.body.matrix);
      put(this.bodies[k.paint]!, this.kart);
      const near = away < CROWD.detailDistance;
      // the discs share one opacity: they come in once a lone kart's would be half in
      const blurred = near && wheelBlur(forwardSpeed(k.state)) > 0.5;
      for (const w of parts.wheels) {
        this.turn.set(k.spin[w.axle]!, w.axle === 0 ? steerAngle(k.state.steer) : 0, 0);
        this.m.compose(this.pos.set(w.x, w.y, w.z), this.q.setFromEuler(this.turn), this.one).premultiply(this.kart);
        put(this.wheels[w.axle]!, this.m);
        if (blurred) put(this.discs[w.axle]!, this.m);
      }
      if (!near || k.state.boostPower <= 0.05) continue;
      this.color.setHex(flameColor(k.state));
      for (const e of parts.exhausts) {
        this.m.compose(this.pos.set(e.x, e.y, e.z + 0.2), this.q.identity(), flameScale(k.state, e.x, time, this.scale)).premultiply(this.kart);
        this.flames.setColorAt(this.flames.count, this.color);
        put(this.flames, this.m);
      }
    }
    for (const mesh of all) mesh.instanceMatrix.needsUpdate = true;
    this.flames.instanceColor!.needsUpdate = true;
  }

  dispose() {
    for (const o of this.group.children) (o as InstancedMesh).dispose();
    disposeObject3D(this.group);
  }
}
