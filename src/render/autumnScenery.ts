import {
  Color, CylinderGeometry, DodecahedronGeometry, Group, IcosahedronGeometry, InstancedMesh, MeshStandardMaterial,
  SphereGeometry,
} from 'three';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';
import { horizonRing, scatter, spotter } from './propSpots';

/** Autumn forest: round trees in orange, red and gold, leaf piles, hay bales, pumpkins and rolling hills. */
export function addAutumnProps(group: Group, path: TrackPath, a: Area) {
  const spot = spotter(path, a);

  // Trees: a trunk and a round, faceted crown in autumn colours
  const treeCount = a.lowDetail ? 150 : 300;
  const trunkGeo = new CylinderGeometry(0.3, 0.45, 3, 5);
  trunkGeo.translate(0, 1.5, 0);
  const crownGeo = new IcosahedronGeometry(2.6, 0);
  crownGeo.translate(0, 4.6, 0);
  const trunks = new InstancedMesh(trunkGeo, new MeshStandardMaterial({ color: 0x6b4a33, flatShading: true }), treeCount);
  const crowns = new InstancedMesh(crownGeo, new MeshStandardMaterial({ flatShading: true, roughness: 0.9 }), treeCount);
  const leaves = [0xe8742c, 0xd9452b, 0xf2b233, 0xc9572a, 0x9aa43a].map((c) => new Color(c));
  scatter(trunks, treeCount, spot, 0, (d, i) => {
    d.rotation.y = a.rand() * Math.PI;
    d.scale.set(1, 0.8 + a.rand() * 0.7, 1);
    d.scale.multiplyScalar(0.75 + a.rand() * 0.6);
    d.updateMatrix();
    crowns.setMatrixAt(i, d.matrix);
    crowns.setColorAt(i, leaves[i % leaves.length]!);
  });
  crowns.count = trunks.count;
  trunks.castShadow = crowns.castShadow = !a.lowDetail;
  group.add(trunks, crowns);

  // Leaf piles near the road
  const piles = new InstancedMesh(new SphereGeometry(1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 60);
  scatter(piles, a.lowDetail ? 30 : 60, spot, -2, (d, i) => {
    d.scale.set(1.2 + a.rand() * 1.6, 0.4 + a.rand() * 0.4, 1 + a.rand() * 1.4);
    piles.setColorAt(i, leaves[(i + 2) % leaves.length]!);
  });
  group.add(piles);

  // Hay bales, lying on their side
  const bales = new InstancedMesh(new CylinderGeometry(1.1, 1.1, 1.6, 10), new MeshStandardMaterial({ color: 0xe2c069, flatShading: true }), 24);
  scatter(bales, 24, spot, 4, (d) => {
    d.position.y = 1.1;
    d.rotation.set(0, a.rand() * 3, Math.PI / 2);
  });
  bales.castShadow = !a.lowDetail;
  group.add(bales);

  // Pumpkins
  const pumpkins = new InstancedMesh(new SphereGeometry(0.6, 8, 6), new MeshStandardMaterial({ color: 0xff8a1f, flatShading: true, roughness: 0.7 }), 40);
  scatter(pumpkins, 40, spot, 1, (d) => {
    d.position.y = 0.4;
    d.scale.set(1 + a.rand() * 0.5, 0.75, 1 + a.rand() * 0.5);
  });
  group.add(pumpkins);

  // Rocks
  const rocks = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ color: 0x8f8a84, flatShading: true }), 30);
  scatter(rocks, 30, spot, 1, (d) => {
    d.position.y = 0.2;
    d.rotation.set(a.rand() * 3, a.rand() * 3, a.rand() * 3);
    d.scale.set(1 + a.rand() * 1.4, 0.6 + a.rand(), 1 + a.rand() * 1.4);
  });
  group.add(rocks);

  // Rolling hills on the horizon, wooded in autumn tones
  const hills = new InstancedMesh(new SphereGeometry(1, 10, 6), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 26);
  const hillColors = [0xb8742f, 0x9c6a34, 0xc98d3a, 0x8a7a3a].map((c) => new Color(c));
  horizonRing(hills, 26, a, [520, 680], (d, i) => {
    d.position.y = -10;
    d.scale.set(110 + a.rand() * 80, 50 + a.rand() * 60, 110 + a.rand() * 80);
    hills.setColorAt(i, hillColors[i % hillColors.length]!);
  });
  group.add(hills);
}
