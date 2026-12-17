import {
  BoxGeometry, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, IcosahedronGeometry, InstancedMesh,
  MeshStandardMaterial, Object3D, SphereGeometry, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';

/** A palm: a leaning trunk of stacked segments and a crown of drooping fronds. */
export function palmTrunk(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const seg = new CylinderGeometry(0.32 - i * 0.03, 0.4 - i * 0.03, 1.8, 6);
    seg.translate(i * 0.25, 0.9 + i * 1.7, 0);
    parts.push(seg.toNonIndexed());
  }
  return mergeGeometries(parts)!;
}

export function palmCrown(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const frond = new ConeGeometry(0.7, 4.2, 4);
    frond.scale(1, 1, 0.25);
    frond.translate(0, 2.1, 0);
    frond.rotateZ(-1.9);
    frond.rotateY((i / 7) * Math.PI * 2);
    parts.push(frond.toNonIndexed());
  }
  const g = mergeGeometries(parts)!;
  g.translate(1.25, 8.6, 0);
  return g;
}

/** Temple ruins, palms, broadleaf canopy, ferns and green hills. */
export function addJungleProps(group: Group, path: TrackPath, a: Area) {
  const d = new Object3D();
  const clear = (x: number, z: number, extra = 0) => Math.abs(path.project(x, z).lateral) > a.minClear + extra;
  const spot = (extra: number) => {
    for (let k = 0; k < 30; k++) {
      const x = a.cx + (a.rand() - 0.5) * a.spanX;
      const z = a.cz + (a.rand() - 0.5) * a.spanZ;
      if (clear(x, z, extra)) return { x, z };
    }
    return null;
  };
  const fill = (mesh: InstancedMesh, count: number, extra: number, place: (i: number, x: number, z: number) => void) => {
    let n = 0;
    for (let i = 0; i < count; i++) {
      const p = spot(extra);
      if (!p) continue;
      place(n, p.x, p.z);
      mesh.setMatrixAt(n, d.matrix);
      n++;
    }
    mesh.count = n;
    return mesh;
  };

  // Broadleaf trees: a trunk and a big lumpy canopy, packed in like a wall of green
  const treeCount = a.lowDetail ? 150 : 300;
  const trunkGeo = new CylinderGeometry(0.45, 0.7, 7, 6);
  trunkGeo.translate(0, 3.5, 0);
  const canopyGeo = new IcosahedronGeometry(1, 0);
  canopyGeo.scale(4.2, 2.6, 4.2);
  canopyGeo.translate(0, 8, 0);
  const trunks = new InstancedMesh(trunkGeo, new MeshStandardMaterial({ color: 0x6b4a2f, flatShading: true }), treeCount);
  const canopies = new InstancedMesh(canopyGeo, new MeshStandardMaterial({ flatShading: true, roughness: 0.9 }), treeCount);
  const greens = [0x1f7a3a, 0x2e8f3e, 0x17663a, 0x3a9a2f, 0x23804a].map((c) => new Color(c));
  fill(trunks, treeCount, 2, (i, x, z) => {
    d.position.set(x, 0, z);
    d.rotation.set(0, a.rand() * Math.PI * 2, 0);
    d.scale.setScalar(0.7 + a.rand() * 0.8);
    d.updateMatrix();
    canopies.setMatrixAt(i, d.matrix);
    canopies.setColorAt(i, greens[i % greens.length]!);
  });
  canopies.count = trunks.count;
  trunks.castShadow = canopies.castShadow = !a.lowDetail;
  group.add(trunks, canopies);

  // Palms, closer to the road
  const palmCount = a.lowDetail ? 50 : 100;
  const palms = new InstancedMesh(palmTrunk(), new MeshStandardMaterial({ color: 0x8a6a44, flatShading: true }), palmCount);
  const crowns = new InstancedMesh(palmCrown(), new MeshStandardMaterial({ color: 0x3fa548, flatShading: true, roughness: 0.8 }), palmCount);
  fill(palms, palmCount, 0, (i, x, z) => {
    d.position.set(x, 0, z);
    d.rotation.set(0, a.rand() * Math.PI * 2, 0);
    d.scale.setScalar(0.8 + a.rand() * 0.5);
    d.updateMatrix();
    crowns.setMatrixAt(i, d.matrix);
  });
  crowns.count = palms.count;
  palms.castShadow = crowns.castShadow = !a.lowDetail;
  group.add(palms, crowns);

  // Ferns and bushes along the verge
  const bushCount = a.lowDetail ? 90 : 180;
  const bushes = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), bushCount);
  const bushGreens = [0x4caf50, 0x2f8f46, 0x66bb4a].map((c) => new Color(c));
  fill(bushes, bushCount, -1, (i, x, z) => {
    d.position.set(x, 0.3, z);
    d.rotation.set(a.rand(), a.rand() * 3, a.rand());
    d.scale.set(1.4 + a.rand() * 1.6, 0.8 + a.rand() * 0.8, 1.4 + a.rand() * 1.6);
    d.updateMatrix();
    bushes.setColorAt(i, bushGreens[i % 3]!);
  });
  group.add(bushes);

  // Stepped temple pyramids, mossy stone
  const stone = [0x8d8f7a, 0x7c8370, 0x9a9882, 0x6f7a62].map((c) => new Color(c));
  const stepGeo = new BoxGeometry(1, 1, 1);
  stepGeo.translate(0, 0.5, 0);
  const temples = new InstancedMesh(stepGeo, new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 12 * 6);
  let t = 0;
  for (let i = 0; i < 12; i++) {
    const p = spot(28);
    if (!p) continue;
    const w = 16 + a.rand() * 14;
    const yaw = a.rand() * Math.PI;
    let y = 0;
    for (let step = 0; step < 6; step++) {
      const h = 3 + a.rand() * 1.5;
      const s = w * (1 - step * 0.15);
      d.position.set(p.x, y, p.z);
      d.rotation.set(0, yaw, 0);
      d.scale.set(s, h, s);
      d.updateMatrix();
      temples.setMatrixAt(t, d.matrix);
      temples.setColorAt(t, stone[(i + step) % stone.length]!);
      t++;
      y += h;
    }
  }
  temples.count = t;
  temples.castShadow = !a.lowDetail;
  temples.receiveShadow = true;
  group.add(temples);

  // Broken columns
  const columns = new InstancedMesh(new CylinderGeometry(0.9, 1, 1, 8), new MeshStandardMaterial({ color: 0xa09d86, flatShading: true }), 40);
  fill(columns, 40, 0, (_i, x, z) => {
    const h = 2 + a.rand() * 6;
    d.position.set(x, h / 2, z);
    d.rotation.set((a.rand() - 0.5) * 0.25, a.rand() * 3, (a.rand() - 0.5) * 0.25);
    d.scale.set(1, h, 1);
    d.updateMatrix();
  });
  columns.castShadow = !a.lowDetail;
  group.add(columns);

  // Stone arches over the road (the "tunnel")
  const arches = path.def.scenery?.arches;
  if (arches) {
    const [from, to] = arches;
    const L = path.length;
    const n = Math.max(2, Math.round(((to - from) * L) / 16));
    const half = path.def.width / 2 + path.def.verge + 1.5;
    const archMat = new MeshStandardMaterial({ color: 0x8d8f7a, flatShading: true, roughness: 1 });
    const pillars = new InstancedMesh(new BoxGeometry(2.4, 10, 2.4), archMat, n * 2);
    const lintels = new InstancedMesh(new BoxGeometry(1, 2.6, 3), archMat, n);
    const vines = new InstancedMesh(new SphereGeometry(1, 6, 4), new MeshStandardMaterial({ color: 0x2f8f46, flatShading: true }), n * 3);
    for (let i = 0; i < n; i++) {
      const s = (from + ((to - from) * i) / (n - 1)) * L;
      const f = path.frameAt(s);
      const yaw = path.yawAt(s);
      for (const side of [-1, 1]) {
        d.position.set(f.x + f.rx * half * side, 5, f.z + f.rz * half * side);
        d.rotation.set(0, yaw, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        pillars.setMatrixAt(i * 2 + (side + 1) / 2, d.matrix);
      }
      d.position.set(f.x, 11.3, f.z);
      d.rotation.set(0, yaw, 0);
      d.scale.set(half * 2 + 2.4, 1, 1);
      d.updateMatrix();
      lintels.setMatrixAt(i, d.matrix);
      for (let k = 0; k < 3; k++) {
        const lat = (a.rand() - 0.5) * half * 1.6;
        d.position.set(f.x + f.rx * lat, 12.4, f.z + f.rz * lat);
        d.rotation.set(0, a.rand() * 3, 0);
        d.scale.set(1.6 + a.rand(), 0.9, 1.6 + a.rand());
        d.updateMatrix();
        vines.setMatrixAt(i * 3 + k, d.matrix);
      }
    }
    pillars.castShadow = lintels.castShadow = !a.lowDetail;
    group.add(pillars, lintels, vines);
  }

  // Green hills on the horizon
  const hills = new InstancedMesh(new SphereGeometry(1, 10, 6), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 24);
  const hillColors = [0x3f7f52, 0x4d8f5c, 0x356f48].map((c) => new Color(c));
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2 + a.rand() * 0.2;
    const r = 560 + a.rand() * 140;
    const h = 60 + a.rand() * 80;
    d.position.set(a.cx + Math.cos(ang) * r, -10, a.cz + Math.sin(ang) * r);
    d.rotation.set(0, a.rand() * Math.PI, 0);
    d.scale.set(120 + a.rand() * 80, h, 120 + a.rand() * 80);
    d.updateMatrix();
    hills.setMatrixAt(i, d.matrix);
    hills.setColorAt(i, hillColors[i % 3]!);
  }
  group.add(hills);
}
