import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Float32BufferAttribute,
  Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  RepeatWrapping, SRGBColorSpace,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from './trackPath';
import { computeCornerSigns } from './cornerSigns';
import { computeWalls, type WallSegment } from './walls';
import { placePads, type BoostPadSpot } from './pads';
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
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function asphaltTexture(): CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  let seed = 424242;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2400; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const v = Math.round(212 + rand() * 43);
    ctx.fillStyle = `rgb(${v},${v},${Math.min(255, v + 3)})`;
    const w = rand() > 0.72 ? 2 : 1;
    const h = rand() > 0.88 ? 2 : 1;
    ctx.fillRect(x, y, w, h);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.repeat.set(3, 1);
  t.anisotropy = 4;
  return t;
}

function chevronSignTexture(turnDir: -1 | 1): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffd426';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#1b1f2a';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 122, 58);
  ctx.fillStyle = '#1b1f2a';
  const centers = turnDir === 1 ? [42, 90] : [38, 86];
  for (const cx of centers) {
    ctx.beginPath();
    if (turnDir === 1) {
      // Left turn: chevrons point left (< <)
      ctx.moveTo(cx + 16, 12);
      ctx.lineTo(cx - 10, 32);
      ctx.lineTo(cx + 16, 52);
      ctx.lineTo(cx + 2, 52);
      ctx.lineTo(cx - 22, 32);
      ctx.lineTo(cx + 2, 12);
    } else {
      // Right turn: chevrons point right (> >)
      ctx.moveTo(cx - 16, 12);
      ctx.lineTo(cx + 10, 32);
      ctx.lineTo(cx - 16, 52);
      ctx.lineTo(cx - 2, 52);
      ctx.lineTo(cx + 22, 32);
      ctx.lineTo(cx - 2, 12);
    }
    ctx.closePath();
    ctx.fill();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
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
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  return t;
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
    map: asphaltTexture(),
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

  // --- Corner chevron signs (visual-only)
  const signs = computeCornerSigns(path);
  if (signs.length > 0) {
    const postGeo = new CylinderGeometry(0.08, 0.09, 1.85, 5).toNonIndexed();
    postGeo.translate(0, 0.925, 0);
    postGeo.deleteAttribute('uv');
    const backGeo = new BoxGeometry(2.1, 0.95, 0.12).toNonIndexed();
    backGeo.translate(0, 1.75, 0);
    backGeo.deleteAttribute('uv');
    const supportGeo = mergeGeometries([postGeo, backGeo])!;
    postGeo.dispose();
    backGeo.dispose();
    const supports = new InstancedMesh(
      supportGeo,
      new MeshStandardMaterial({ color: 0x262b38, flatShading: true, roughness: 0.7 }),
      signs.length,
    );
    supports.castShadow = true;
    signs.forEach((s, i) => {
      dummy.position.set(s.x, 0, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      supports.setMatrixAt(i, dummy.matrix);
    });
    group.add(supports);

    for (const dir of [1, -1] as const) {
      const subset = signs.filter((s) => s.turnDir === dir);
      if (subset.length === 0) continue;
      const tex = chevronSignTexture(dir);
      const faceGeo = new PlaneGeometry(2.04, 0.9);
      faceGeo.translate(0, 1.75, 0.07);
      const faces = new InstancedMesh(
        faceGeo,
        new MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.45 }),
        subset.length,
      );
      subset.forEach((s, i) => {
        dummy.position.set(s.x, 0, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        faces.setMatrixAt(i, dummy.matrix);
      });
      group.add(faces);
    }
  }

  // --- Start/finish line and gantry
  const startS = def.startAt * path.length;
  const sf = path.frameAt(startS);
  const startYaw = Math.atan2(sf.tx, sf.tz);
  const line = new Mesh(
    new PlaneGeometry(def.width, 2),
    new MeshBasicMaterial({ map: checkerTexture() }),
  );
  // lay flat, then turn so the plane's width spans the road
  line.rotation.order = 'YXZ';
  line.rotation.set(-Math.PI / 2, startYaw, 0);
  line.position.set(sf.x, 0.04, sf.z);
  group.add(line);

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
  group.add(gantry);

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
