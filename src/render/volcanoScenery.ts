import {
  CircleGeometry, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, IcosahedronGeometry, InstancedMesh,
  Mesh, MeshStandardMaterial, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';
import { horizonRing, scatter, spotter } from './propSpots';

/** A dead tree: a bare trunk with two crooked branches. */
function deadTree(): BufferGeometry {
  const trunk = new CylinderGeometry(0.18, 0.35, 4, 5);
  trunk.translate(0, 2, 0);
  const b1 = new CylinderGeometry(0.08, 0.14, 1.8, 4);
  b1.rotateZ(0.8);
  b1.translate(0.6, 3, 0);
  const b2 = new CylinderGeometry(0.07, 0.12, 1.4, 4);
  b2.rotateZ(-0.9);
  b2.translate(-0.5, 3.5, 0);
  return mergeGeometries([trunk, b1, b2].map((g) => g.toNonIndexed()))!;
}

export interface Smoke {
  update(time: number): void;
}

/** Volcano: black rock, glowing lava pools, dead trees and a smoking volcano on the horizon. */
export function addVolcanoProps(group: Group, path: TrackPath, a: Area): Smoke {
  const spot = spotter(path, a);

  // Lava pools: flat glowing discs, kept back from the road
  const lava = new InstancedMesh(new CircleGeometry(1, 12), new MeshStandardMaterial({ color: 0xff6a1a, emissive: 0xff4a00, emissiveIntensity: 1.4 }), 22);
  const crust = new InstancedMesh(new CircleGeometry(1, 12), new MeshStandardMaterial({ color: 0x241c1a, roughness: 1 }), 22);
  scatter(lava, 22, spot, 10, (d, i) => {
    const r = 4 + a.rand() * 7;
    d.position.y = 0.05;
    d.rotation.x = -Math.PI / 2;
    d.scale.set(r, r * (0.6 + a.rand() * 0.4), 1);
    d.updateMatrix();
    // a dark rim just under the glow
    const rim = d.clone();
    rim.position.y = 0.03;
    rim.scale.multiplyScalar(1.25);
    rim.updateMatrix();
    crust.setMatrixAt(i, rim.matrix);
  });
  crust.count = lava.count;
  group.add(crust, lava);

  // Basalt boulders and spires
  const rocks = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ color: 0x3a3436, flatShading: true }), 80);
  scatter(rocks, a.lowDetail ? 50 : 80, spot, 1, (d) => {
    d.position.y = 0.3;
    d.rotation.set(a.rand() * 3, a.rand() * 3, a.rand() * 3);
    d.scale.set(1 + a.rand() * 2, 0.7 + a.rand() * 1.4, 1 + a.rand() * 2);
  });
  rocks.castShadow = !a.lowDetail;
  const spireGeo = new ConeGeometry(1, 1, 5);
  spireGeo.translate(0, 0.5, 0);
  const spires = new InstancedMesh(spireGeo, new MeshStandardMaterial({ color: 0x2c2729, flatShading: true }), 30);
  scatter(spires, 30, spot, 8, (d) => {
    d.rotation.y = a.rand() * 3;
    d.scale.set(2 + a.rand() * 3, 8 + a.rand() * 14, 2 + a.rand() * 3);
  });
  spires.castShadow = !a.lowDetail;
  group.add(rocks, spires);

  // Dead trees
  const treeCount = a.lowDetail ? 40 : 80;
  const trees = new InstancedMesh(deadTree(), new MeshStandardMaterial({ color: 0x4a3a33, flatShading: true }), treeCount);
  scatter(trees, treeCount, spot, 0, (d) => {
    d.rotation.y = a.rand() * Math.PI * 2;
    d.scale.setScalar(0.8 + a.rand() * 0.6);
  });
  trees.castShadow = !a.lowDetail;
  group.add(trees);

  // Dark ridges on the horizon
  const ridges = new InstancedMesh(new ConeGeometry(1, 1, 5), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 24);
  const ridgeColors = [0x3b3036, 0x4a3a3e, 0x2f272c].map((c) => new Color(c));
  horizonRing(ridges, 24, a, [560, 700], (d, i) => {
    const h = 60 + a.rand() * 90;
    d.position.y = h / 2 - 5;
    d.scale.set(100 + a.rand() * 80, h, 100 + a.rand() * 80);
    ridges.setColorAt(i, ridgeColors[i % 3]!);
  });
  group.add(ridges);

  // The volcano: a big cone with a glowing crater, behind the far side of the track
  const ang = a.rand() * Math.PI * 2;
  const vx = a.cx + Math.cos(ang) * 470;
  const vz = a.cz + Math.sin(ang) * 470;
  const cone = new Mesh(new CylinderGeometry(28, 170, 190, 9, 1, true), new MeshStandardMaterial({ color: 0x3e3236, flatShading: true, roughness: 1 }));
  cone.position.set(vx, 90, vz);
  const crater = new Mesh(new CircleGeometry(28, 9), new MeshStandardMaterial({ color: 0xff7a2a, emissive: 0xff5000, emissiveIntensity: 1.6 }));
  crater.rotation.x = -Math.PI / 2;
  crater.position.set(vx, 184, vz);
  group.add(cone, crater);

  // Smoke rising from it, puffs cycling up and fading out by growing
  const puffs = new InstancedMesh(new IcosahedronGeometry(1, 0), new MeshStandardMaterial({ color: 0x5b5458, flatShading: true, roughness: 1 }), 10);
  group.add(puffs);
  const m = new Mesh();
  return {
    update(time: number) {
      for (let i = 0; i < 10; i++) {
        const t = (time * 0.05 + i / 10) % 1;
        m.position.set(vx + t * 40, 190 + t * 160, vz + t * 15);
        m.scale.setScalar(14 + t * 40);
        m.rotation.set(i, i * 2, 0);
        m.updateMatrix();
        puffs.setMatrixAt(i, m.matrix);
      }
      puffs.instanceMatrix.needsUpdate = true;
    },
  };
}
