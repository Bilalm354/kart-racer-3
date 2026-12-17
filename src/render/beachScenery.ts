import {
  Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, InstancedMesh, Mesh, MeshStandardMaterial,
  RingGeometry, SphereGeometry, BoxGeometry, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';
import { palmCrown, palmTrunk } from './jungleScenery';
import { horizonRing, scatter, spotter } from './propSpots';

/** A beach umbrella: pole and a shallow cone canopy (the canopy is coloured per instance). */
function umbrellaPole(): BufferGeometry {
  const g = new CylinderGeometry(0.06, 0.06, 2.6, 5);
  g.translate(0, 1.3, 0);
  return g;
}
function umbrellaTop(): BufferGeometry {
  const g = new ConeGeometry(1.6, 0.7, 8);
  g.translate(0, 2.8, 0);
  return g;
}
/** A beach hut: a box with a pitched roof, merged. */
function hutGeometry(): BufferGeometry {
  const body = new BoxGeometry(3, 2.4, 2.6);
  body.translate(0, 1.2, 0);
  const roof = new ConeGeometry(2.4, 1.4, 4);
  roof.rotateY(Math.PI / 4);
  roof.translate(0, 3.1, 0);
  return mergeGeometries([body.toNonIndexed(), roof.toNonIndexed()])!;
}

/** Beach coast: the track on a sandy island, sea all round, palms, umbrellas, huts and islands offshore. */
export function addBeachProps(group: Group, path: TrackPath, a: Area) {
  // the island: the track's extent plus a beach; the sea starts at its edge
  const island = Math.hypot((a.spanX - 200) / 2, (a.spanZ - 200) / 2) + 70;
  const anySpot = spotter(path, a);
  const spot = (extra: number) => {
    for (let k = 0; k < 8; k++) {
      const p = anySpot(extra);
      if (p && Math.hypot(p.x - a.cx, p.z - a.cz) < island - 12) return p;
    }
    return null;
  };

  const sea = new Mesh(new RingGeometry(island, 1500, 64, 1), new MeshStandardMaterial({ color: 0x2aa7c9, roughness: 0.25, metalness: 0.1 }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(a.cx, 0.03, a.cz);
  const shallows = new Mesh(new RingGeometry(island - 6, island + 26, 64, 1), new MeshStandardMaterial({ color: 0x6fd6d9, roughness: 0.4 }));
  shallows.rotation.x = -Math.PI / 2;
  shallows.position.set(a.cx, 0.04, a.cz);
  const foam = new Mesh(new RingGeometry(island - 7, island - 5, 64, 1), new MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
  foam.rotation.x = -Math.PI / 2;
  foam.position.set(a.cx, 0.05, a.cz);
  sea.receiveShadow = shallows.receiveShadow = true;
  group.add(sea, shallows, foam);

  // Palms
  const palmCount = a.lowDetail ? 60 : 120;
  const palms = new InstancedMesh(palmTrunk(), new MeshStandardMaterial({ color: 0x9a7a52, flatShading: true }), palmCount);
  const crowns = new InstancedMesh(palmCrown(), new MeshStandardMaterial({ color: 0x46b04e, flatShading: true, roughness: 0.8 }), palmCount);
  scatter(palms, palmCount, spot, 0, (d, i) => {
    d.rotation.y = a.rand() * Math.PI * 2;
    d.scale.setScalar(0.8 + a.rand() * 0.5);
    d.updateMatrix();
    crowns.setMatrixAt(i, d.matrix);
  });
  crowns.count = palms.count;
  palms.castShadow = crowns.castShadow = !a.lowDetail;
  group.add(palms, crowns);

  // Umbrellas, bright canopies
  const umbrellaCount = a.lowDetail ? 30 : 60;
  const poles = new InstancedMesh(umbrellaPole(), new MeshStandardMaterial({ color: 0xf4f1ea }), umbrellaCount);
  const tops = new InstancedMesh(umbrellaTop(), new MeshStandardMaterial({ flatShading: true, roughness: 0.7 }), umbrellaCount);
  const brights = [0xff5a5a, 0xffd23f, 0x46b4ff, 0xff8ad8, 0x5ad17a].map((c) => new Color(c));
  scatter(poles, umbrellaCount, spot, 2, (d, i) => {
    d.rotation.set((a.rand() - 0.5) * 0.25, a.rand() * 3, (a.rand() - 0.5) * 0.25);
    d.updateMatrix();
    tops.setMatrixAt(i, d.matrix);
    tops.setColorAt(i, brights[i % brights.length]!);
  });
  tops.count = poles.count;
  group.add(poles, tops);

  // Huts, a little further back
  const huts = new InstancedMesh(hutGeometry(), new MeshStandardMaterial({ flatShading: true, roughness: 0.9 }), 14);
  const hutColors = [0xfff3d6, 0x9fe0f0, 0xffc2a8].map((c) => new Color(c));
  scatter(huts, 14, spot, 14, (d, i) => {
    d.rotation.y = a.rand() * Math.PI;
    huts.setColorAt(i, hutColors[i % 3]!);
  });
  huts.castShadow = !a.lowDetail;
  group.add(huts);

  // Rocks on the sand
  const rocks = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ color: 0xb9a58a, flatShading: true }), 36);
  scatter(rocks, 36, spot, 1, (d) => {
    d.position.y = 0.2;
    d.rotation.set(a.rand() * 3, a.rand() * 3, a.rand() * 3);
    d.scale.set(1 + a.rand() * 1.5, 0.5 + a.rand() * 0.8, 1 + a.rand() * 1.5);
  });
  group.add(rocks);

  // Green islands offshore
  const isles = new InstancedMesh(new SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 18);
  const isleColors = [0x4fa058, 0x5cb865, 0x3e8a4a].map((c) => new Color(c));
  horizonRing(isles, 18, a, [island + 220, island + 520], (d, i) => {
    d.position.y = -2;
    d.scale.set(50 + a.rand() * 60, 18 + a.rand() * 30, 40 + a.rand() * 50);
    isles.setColorAt(i, isleColors[i % 3]!);
  });
  group.add(isles);
}
