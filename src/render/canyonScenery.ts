import {
  Color, CylinderGeometry, DodecahedronGeometry, Group, InstancedMesh, MeshStandardMaterial, Object3D,
  SphereGeometry, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from '../track/trackPath';

export interface Area {
  cx: number;
  cz: number;
  spanX: number;
  spanZ: number;
  /** keep props at least this far from the centreline */
  minClear: number;
  rand: () => number;
  lowDetail: boolean;
}

/** A saguaro: trunk plus two bent arms, merged into one geometry. */
function cactusGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const trunk = new CylinderGeometry(0.45, 0.5, 5, 7);
  trunk.translate(0, 2.5, 0);
  parts.push(trunk);
  for (const [side, h, len] of [[1, 2.2, 1.6], [-1, 2.9, 1.2]] as const) {
    const out = new CylinderGeometry(0.3, 0.3, 1.1, 6);
    out.rotateZ(Math.PI / 2);
    out.translate(side * 0.9, h, 0);
    const up = new CylinderGeometry(0.3, 0.32, len, 6);
    up.translate(side * 1.4, h + len / 2 - 0.1, 0);
    parts.push(out, up);
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

/** Desert set dressing: cacti, banded mesas, rock spires and distant cliffs. */
export function addCanyonProps(group: Group, path: TrackPath, a: Area) {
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

  // Cacti
  const cactusCount = a.lowDetail ? 70 : 140;
  const cacti = new InstancedMesh(cactusGeometry(), new MeshStandardMaterial({ color: 0x4f9a4a, flatShading: true, roughness: 0.9 }), cactusCount);
  const greens = [0x4f9a4a, 0x5fae54, 0x468a43].map((c) => new Color(c));
  let n = 0;
  for (let i = 0; i < cactusCount; i++) {
    const p = spot(0);
    if (!p) continue;
    d.position.set(p.x, 0, p.z);
    d.rotation.set(0, a.rand() * Math.PI * 2, 0);
    d.scale.setScalar(0.7 + a.rand() * 0.7);
    d.updateMatrix();
    cacti.setMatrixAt(n, d.matrix);
    cacti.setColorAt(n, greens[n % 3]!);
    n++;
  }
  cacti.count = n;
  cacti.castShadow = !a.lowDetail;
  group.add(cacti);

  // Mesas: stacked, banded, flat-topped rock
  const bands = [0xc4643a, 0xd9894f, 0xb5532f, 0xe0a36a].map((c) => new Color(c));
  const mesaGeo = new CylinderGeometry(0.85, 1, 1, 7);
  mesaGeo.translate(0, 0.5, 0);
  const mesaCount = 26;
  const mesas = new InstancedMesh(mesaGeo, new MeshStandardMaterial({ flatShading: true, roughness: 1 }), mesaCount * 3);
  let m = 0;
  for (let i = 0; i < mesaCount; i++) {
    const p = spot(22);
    if (!p) continue;
    const w = 10 + a.rand() * 16;
    let y = 0;
    const yaw = a.rand() * Math.PI;
    for (let layer = 0; layer < 3; layer++) {
      const h = 4 + a.rand() * 7;
      const s = w * (1 - layer * 0.18);
      d.position.set(p.x, y, p.z);
      d.rotation.set(0, yaw, 0);
      d.scale.set(s, h, s * (0.7 + a.rand() * 0.3));
      d.updateMatrix();
      mesas.setMatrixAt(m, d.matrix);
      mesas.setColorAt(m, bands[(i + layer) % bands.length]!);
      m++;
      y += h;
    }
  }
  mesas.count = m;
  mesas.castShadow = !a.lowDetail;
  mesas.receiveShadow = true;
  group.add(mesas);

  // Boulders
  const boulders = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ color: 0xa8643f, flatShading: true }), 50);
  for (let i = 0; i < 50; i++) {
    const p = spot(1) ?? { x: a.cx, z: a.cz };
    d.position.set(p.x, 0.3, p.z);
    d.rotation.set(a.rand() * 3, a.rand() * 3, a.rand() * 3);
    d.scale.set(1 + a.rand() * 2, 0.7 + a.rand(), 1 + a.rand() * 2);
    d.updateMatrix();
    boulders.setMatrixAt(i, d.matrix);
  }
  group.add(boulders);

  // Low dunes
  const dunes = new InstancedMesh(new SphereGeometry(1, 10, 6), new MeshStandardMaterial({ color: 0xe8be7a, flatShading: true, roughness: 1 }), 30);
  for (let i = 0; i < 30; i++) {
    const p = spot(30) ?? { x: a.cx, z: a.cz };
    d.position.set(p.x, -1, p.z);
    d.rotation.set(0, a.rand() * 3, 0);
    d.scale.set(18 + a.rand() * 20, 3 + a.rand() * 4, 10 + a.rand() * 12);
    d.updateMatrix();
    dunes.setMatrixAt(i, d.matrix);
  }
  group.add(dunes);

  // Canyon cliffs on the horizon
  const cliffs = new InstancedMesh(new CylinderGeometry(0.75, 1, 1, 6), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 30);
  const cliffColors = [0xb4583a, 0xc9714a, 0x9c4a33].map((c) => new Color(c));
  for (let i = 0; i < 30; i++) {
    const ang = (i / 30) * Math.PI * 2 + a.rand() * 0.15;
    const r = 520 + a.rand() * 140;
    const h = 60 + a.rand() * 90;
    d.position.set(a.cx + Math.cos(ang) * r, h / 2 - 5, a.cz + Math.sin(ang) * r);
    d.rotation.set(0, a.rand() * Math.PI, 0);
    d.scale.set(90 + a.rand() * 70, h, 90 + a.rand() * 70);
    d.updateMatrix();
    cliffs.setMatrixAt(i, d.matrix);
    cliffs.setColorAt(i, cliffColors[i % 3]!);
  }
  group.add(cliffs);
}
