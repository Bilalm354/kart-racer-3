import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Float32BufferAttribute,
  Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  RepeatWrapping, SRGBColorSpace,
} from 'three';
import type { TrackPath } from './trackPath';
import { computeWalls, type WallSegment } from './walls';
import { placePads, type BoostPadSpot } from './pads';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeObject3D } from '../render/dispose';

export type { WallSegment };



export interface BuiltTrack {
  group: Group;
  walls: WallSegment[];
  pads: BoostPadSpot[];
  /** call every frame to animate pads etc. */
  update(time: number): void;
  dispose(): void;
}

const WALL_THICKNESS = 1;
const WALL_HEIGHT = 1.1;

/** One stack of three tyres, a metre across, for the Scrapyard's tyre walls: open sides, a cap on top. */
function tyreStack(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const t = new CylinderGeometry(0.5, 0.5, 0.32, 8, 1, true);
    t.translate(0, 0.17 + k * 0.35, 0);
    parts.push(t.toNonIndexed());
  }
  const cap = new CylinderGeometry(0.5, 0.5, 0.02, 8, 1, false);
  cap.translate(0, 1.03, 0);
  parts.push(cap.toNonIndexed());
  return mergeGeometries(parts)!;
}

/** Tyre walls instead of the red and white barriers: stacks a metre apart along every wall segment, every few painted. */
function tyreWalls(walls: WallSegment[]): InstancedMesh {
  let count = 0;
  for (const w of walls) count += Math.max(1, Math.round(w.length));
  const mesh = new InstancedMesh(tyreStack(), new MeshStandardMaterial({ roughness: 0.95, flatShading: true }), count);
  const d = new Object3D();
  const black = new Color(0x26262b);
  const painted = [new Color(0xff7a1a), new Color(0xf5f5f5), new Color(0xffd23f)];
  let i = 0;
  walls.forEach((w, wi) => {
    const n = Math.max(1, Math.round(w.length));
    const fx = Math.sin(w.yaw);
    const fz = Math.cos(w.yaw);
    for (let k = 0; k < n; k++) {
      const along = ((k + 0.5) / n - 0.5) * w.length;
      d.position.set(w.x + fx * along, 0, w.z + fz * along);
      d.rotation.set(0, (wi * 7 + k) * 0.9, 0);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      mesh.setColorAt(i, (wi * 3 + k) % 9 === 0 ? painted[(wi + k) % 3]! : black);
      i++;
    }
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A flat ribbon that follows the centerline between two lateral offsets. */
function ribbon(
  path: TrackPath,
  from: number,
  to: number,
  y: number,
  colorAt?: (i: number) => Color,
): BufferGeometry {
  const n = path.samples.length;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = path.samples[i]!;
    const b = path.samples[(i + 1) % n]!;
    const ra = { x: -a.tz, z: a.tx };
    const rb = { x: -b.tz, z: b.tx };
    const v = [
      [a.x + ra.x * from, a.z + ra.z * from],
      [a.x + ra.x * to, a.z + ra.z * to],
      [b.x + rb.x * from, b.z + rb.z * from],
      [b.x + rb.x * to, b.z + rb.z * to],
    ] as const;
    // two triangles, wound so the face points up (+Y)
    for (const k of [0, 1, 2, 1, 3, 2]) {
      pos.push(v[k]![0], y, v[k]![1]);
      uv.push(k % 2, (i + (k >= 2 ? 1 : 0)) / 4);
      if (colorAt) {
        const c = colorAt(i);
        col.push(c.r, c.g, c.b);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  if (colorAt) g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Texture from a canvas with its mip levels drawn on the CPU. Some phone GPUs
 * (ANGLE on Metal) build black mips for sRGB textures, which turned flat road
 * decals black where they're seen at a low angle; this skips the GPU's
 * generateMipmap entirely.
 */
export function canvasTexture(c: HTMLCanvasElement): CanvasTexture {
  const levels: HTMLCanvasElement[] = [c];
  let prev = c;
  while (prev.width > 1 || prev.height > 1) {
    const next = document.createElement('canvas');
    next.width = Math.max(1, prev.width >> 1);
    next.height = Math.max(1, prev.height >> 1);
    const ctx = next.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(prev, 0, 0, next.width, next.height);
    levels.push(next);
    prev = next;
  }
  const t = new CanvasTexture(c);
  t.mipmaps = levels;
  t.generateMipmaps = false;
  t.colorSpace = SRGBColorSpace;
  return t;
}

function checkerTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#111' : '#fff';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  return canvasTexture(c);
}

function chevronTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ff8a00';
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = '#ffe14d';
  for (let i = 0; i < 2; i++) {
    const y = i * 64;
    ctx.beginPath();
    ctx.moveTo(6, y + 44);
    ctx.lineTo(32, y + 14);
    ctx.lineTo(58, y + 44);
    ctx.lineTo(58, y + 58);
    ctx.lineTo(32, y + 28);
    ctx.lineTo(6, y + 58);
    ctx.closePath();
    ctx.fill();
  }
  const t = canvasTexture(c);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  return t;
}

/** A chequered line across the road with a gantry over it, `s` metres along the lap. */
export function buildGate(path: TrackPath, s: number): Group {
  const def = path.def;
  const half = def.width / 2;
  const gate = new Group();
  const sf = path.frameAt(s);
  const startYaw = Math.atan2(sf.tx, sf.tz);
  const line = new Mesh(
    new PlaneGeometry(def.width, 2),
    new MeshBasicMaterial({ map: checkerTexture() }),
  );
  // lay flat, then turn so the plane's width spans the road
  line.rotation.order = 'YXZ';
  line.rotation.set(-Math.PI / 2, startYaw, 0);
  line.position.set(sf.x, 0.04, sf.z);
  gate.add(line);

  const gantry = new Group();
  const postMat = new MeshStandardMaterial({ color: 0x2b2f3a, flatShading: true });
  for (const side of [-1, 1]) {
    const post = new Mesh(new CylinderGeometry(0.35, 0.45, 7, 6), postMat);
    post.position.set(side * (half + 1.5), 3.5, 0);
    post.castShadow = true;
    gantry.add(post);
  }
  const banner = new Mesh(
    new BoxGeometry(def.width + 4, 1.6, 0.4),
    new MeshStandardMaterial({ map: checkerTexture(), flatShading: true }),
  );
  banner.position.y = 6.6;
  banner.castShadow = true;
  gantry.add(banner);
  gantry.position.set(sf.x, 0, sf.z);
  // posts are laid out along local X, which this rotation lines up across the road
  gantry.rotation.y = startYaw;
  gate.add(gantry);
  return gate;
}

export function buildTrack(path: TrackPath): BuiltTrack {
  const def = path.def;
  const group = new Group();
  group.name = 'track';
  const half = def.width / 2;
  const n = path.samples.length;

  // --- Road
  const roadMat = new MeshStandardMaterial({
    color: def.palette.road,
    roughness: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });
  const road = new Mesh(ribbon(path, -half, half, 0.02), roadMat);
  road.receiveShadow = true;
  group.add(road);

  // Edge lines
  const lineMat = new MeshBasicMaterial({ color: 0xf4f4f4 });
  for (const side of [-1, 1]) {
    const inner = side * (half - 0.6);
    const outer = side * (half - 0.25);
    const g = ribbon(path, Math.min(inner, outer), Math.max(inner, outer), 0.03);
    group.add(new Mesh(g, lineMat));
  }

  // Curbs on corners: red/white stripes just outside the road.
  const red = new Color(0xe8402f);
  const white = new Color(0xffffff);
  const curbIndices = path.samples.map((p) => Math.abs(p.curvature) > 1 / 70);
  const curbMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  for (const side of [-1, 1]) {
    const from = side > 0 ? half : -half - 1.3;
    const to = side > 0 ? half + 1.3 : -half;
    const geo = ribbon(path, from, to, 0.035, (i) => (Math.floor(i / 2) % 2 ? red : white));
    // Drop triangles that are not on a corner.
    const pos = geo.getAttribute('position');
    const keep: number[] = [];
    const colors: number[] = [];
    const colAttr = geo.getAttribute('color');
    for (let i = 0; i < n; i++) {
      if (!curbIndices[i] && !curbIndices[(i + 1) % n]) continue;
      for (let k = 0; k < 6; k++) {
        const idx = i * 6 + k;
        keep.push(pos.getX(idx), pos.getY(idx), pos.getZ(idx));
        colors.push(colAttr.getX(idx), colAttr.getY(idx), colAttr.getZ(idx));
      }
    }
    const curb = new BufferGeometry();
    curb.setAttribute('position', new Float32BufferAttribute(keep, 3));
    curb.setAttribute('color', new Float32BufferAttribute(colors, 3));
    curb.computeVertexNormals();
    geo.dispose();
    const m = new Mesh(curb, curbMat);
    m.receiveShadow = true;
    group.add(m);
  }

  // --- Barriers
  const walls = computeWalls(path);
  if (def.theme === 'scrapyard') group.add(tyreWalls(walls));
  else {
    const wallGeo = new BoxGeometry(WALL_THICKNESS, WALL_HEIGHT, 1);
    wallGeo.translate(0, WALL_HEIGHT / 2, 0);
    const wallMesh = new InstancedMesh(
      wallGeo,
      new MeshStandardMaterial({ roughness: 0.7, flatShading: true }),
      walls.length,
    );
    const dummy = new Object3D();
    const wallRed = new Color(0xe23d3d);
    const wallWhite = new Color(0xf5f5f5);
    walls.forEach((w, i) => {
      dummy.position.set(w.x, 0, w.z);
      dummy.rotation.set(0, w.yaw, 0);
      dummy.scale.set(1, 1, w.length + 0.05);
      dummy.updateMatrix();
      wallMesh.setMatrixAt(i, dummy.matrix);
      wallMesh.setColorAt(i, Math.floor(i / 2) % 2 ? wallRed : wallWhite);
    });
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    group.add(wallMesh);
  }

  group.add(buildGate(path, def.startAt * path.length));

  // --- Boost pads
  const chevron = chevronTexture();
  const padMat = new MeshBasicMaterial({ map: chevron });
  const pads = placePads(path);
  for (const p of pads) {
    const mesh = new Mesh(new PlaneGeometry(p.halfWidth * 2, p.halfLength * 2), padMat);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.set(-Math.PI / 2, p.yaw + Math.PI, 0);
    mesh.position.set(p.x, 0.05, p.z);
    group.add(mesh);
  }

  return {
    group,
    walls,
    pads,
    update(time: number) {
      chevron.offset.y = -time * 1.6;
    },
    dispose() {
      disposeObject3D(group);
    },
  };
}
