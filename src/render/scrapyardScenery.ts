import {
  BoxGeometry, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, InstancedMesh, Mesh,
  MeshStandardMaterial, Object3D, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';
import { horizonRing, scatter, spotter, trackReach } from './propSpots';

/** widest a horizon scrap hill gets (its base radius), metres */
const SCRAP_HILL_MAX_R = 90;

export interface CraneSway {
  update(time: number): void;
}

/** A crushed car: a squashed body with a lower, narrower cabin block on top. */
function crushedCar(): BufferGeometry {
  const body = new BoxGeometry(4, 0.7, 1.9);
  body.translate(0, 0.35, 0);
  const cabin = new BoxGeometry(2.2, 0.35, 1.7);
  cabin.translate(-0.2, 0.86, 0);
  return mergeGeometries([body.toNonIndexed(), cabin.toNonIndexed()])!;
}

/** A lattice-ish crane: a tower, a jib reaching `reach` m along +X, a counter-jib and a weight. */
function crane(reach: number, height: number, yellow: MeshStandardMaterial, dark: MeshStandardMaterial): { root: Group; hook: Group } {
  const root = new Group();
  const tower = new Mesh(new BoxGeometry(1.4, height, 1.4), yellow);
  tower.position.y = height / 2;
  const cab = new Mesh(new BoxGeometry(2, 1.6, 2), dark);
  cab.position.set(0, height - 0.6, 0);
  const jib = new Mesh(new BoxGeometry(reach + 10, 0.9, 0.9), yellow);
  jib.position.set((reach - 10) / 2, height + 0.6, 0);
  const weight = new Mesh(new BoxGeometry(2.6, 2, 1.6), dark);
  weight.position.set(-8.5, height - 0.2, 0);
  const peak = new Mesh(new ConeGeometry(0.8, 4, 4), yellow);
  peak.position.set(0, height + 2.6, 0);
  for (const m of [tower, cab, jib, weight, peak]) m.castShadow = true;
  root.add(tower, cab, jib, weight, peak);
  // the hook hangs from the jib's end and sways (the group pivots at the jib)
  const hook = new Group();
  hook.position.set(reach, height + 0.2, 0);
  root.add(hook);
  return { root, hook };
}

/**
 * Scrapyard (Rampage's track): rusty dirt, stacks of crushed cars, tyre piles,
 * oil drums, scrap heaps on the horizon, a crane with a magnet swinging over
 * the start and another out back. The tyre walls along the road are the
 * track's barriers (track/buildTrack.ts).
 */
export function addScrapyardProps(group: Group, path: TrackPath, a: Area): CraneSway {
  const spot = spotter(path, a);
  const d = new Object3D();

  // Stacks of crushed cars, 2-5 high, each car a faded colour and a little askew
  const carColors = [0xa0522d, 0x6b7b8c, 0x8a3b2a, 0x5f7558, 0xc2a14a, 0x7a6a8a, 0x9a9a92, 0x3f5b7a].map((c) => new Color(c));
  const stacks = a.lowDetail ? 40 : 70;
  const cars = new InstancedMesh(crushedCar(), new MeshStandardMaterial({ flatShading: true, roughness: 0.85, metalness: 0.1 }), stacks * 5);
  let n = 0;
  for (let i = 0; i < stacks; i++) {
    const p = spot(3);
    if (!p) continue;
    const yaw = a.rand() * Math.PI;
    const high = 2 + Math.floor(a.rand() * 4);
    for (let k = 0; k < high; k++) {
      d.position.set(p.x + (a.rand() - 0.5) * 0.4, k * 1.02, p.z + (a.rand() - 0.5) * 0.4);
      d.rotation.set((a.rand() - 0.5) * 0.06, yaw + (a.rand() - 0.5) * 0.35, (a.rand() - 0.5) * 0.06);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      cars.setMatrixAt(n, d.matrix);
      cars.setColorAt(n, carColors[(i * 3 + k) % carColors.length]!);
      n++;
    }
  }
  cars.count = n;
  cars.castShadow = !a.lowDetail;
  group.add(cars);

  // Loose tyre piles: tyres lying flat in little heaps
  const tyreGeo = new CylinderGeometry(0.55, 0.55, 0.32, 9);
  const tyres = new InstancedMesh(tyreGeo, new MeshStandardMaterial({ color: 0x232327, flatShading: true, roughness: 0.95 }), 160);
  let t = 0;
  for (let i = 0; i < 32 && t < 156; i++) {
    const p = spot(1);
    if (!p) continue;
    const count = 3 + Math.floor(a.rand() * 3);
    for (let k = 0; k < count && t < 160; k++) {
      d.position.set(p.x + (a.rand() - 0.5) * 1.6, 0.16 + k * 0.3, p.z + (a.rand() - 0.5) * 1.6);
      d.rotation.set((a.rand() - 0.5) * 0.3, 0, (a.rand() - 0.5) * 0.3);
      d.updateMatrix();
      tyres.setMatrixAt(t++, d.matrix);
    }
  }
  tyres.count = t;
  group.add(tyres);

  // Oil drums, some tipped over
  const drumColors = [0xc23b2a, 0x2f6fb0, 0x3c8a4a, 0xd9a23a].map((c) => new Color(c));
  const drums = new InstancedMesh(new CylinderGeometry(0.45, 0.45, 1.2, 10), new MeshStandardMaterial({ flatShading: true, roughness: 0.6 }), 50);
  scatter(drums, 50, spot, 0, (dd, i) => {
    const tipped = a.rand() < 0.3;
    dd.position.y = tipped ? 0.45 : 0.6;
    dd.rotation.set(tipped ? Math.PI / 2 : 0, a.rand() * 3, 0);
    drums.setColorAt(i, drumColors[i % drumColors.length]!);
  });
  drums.castShadow = !a.lowDetail;
  group.add(drums);

  // Scrap heaps: lumpy grey-brown mounds near and far
  const heapColors = [0x6f6258, 0x5a524c, 0x80705f, 0x4e4844].map((c) => new Color(c));
  const heaps = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 30);
  scatter(heaps, 30, spot, 14, (dd, i) => {
    dd.position.y = -1;
    dd.rotation.set(a.rand() * 3, a.rand() * 3, a.rand() * 3);
    dd.scale.set(5 + a.rand() * 6, 3 + a.rand() * 4, 5 + a.rand() * 6);
    heaps.setColorAt(i, heapColors[i % heapColors.length]!);
  });
  heaps.name = 'scrap-heaps';
  group.add(heaps);
  // big scrap hills on the horizon, always out beyond the track (the Scrapyard is ~460 m from
  // its centre to its far edge: a fixed ring used to put hills right on the road)
  const out = trackReach(path, a) + path.def.width / 2 + SCRAP_HILL_MAX_R + 30;
  const far = new InstancedMesh(new ConeGeometry(1, 1, 6), new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 22);
  far.name = 'scrap-hills';
  horizonRing(far, 22, a, [out, out + 80], (dd, i) => {
    const h = 30 + a.rand() * 45;
    dd.position.y = h / 2 - 4;
    dd.scale.set(SCRAP_HILL_MAX_R - a.rand() * 40, h, SCRAP_HILL_MAX_R - a.rand() * 40);
    far.setColorAt(i, heapColors[(i + 1) % heapColors.length]!);
  });
  group.add(far);

  // Cranes: one by the start with its magnet over the road, one out back
  const yellow = new MeshStandardMaterial({ color: 0xf2b233, flatShading: true, roughness: 0.6 });
  const dark = new MeshStandardMaterial({ color: 0x2d2f36, flatShading: true, roughness: 0.7 });
  const start = path.frameAt(path.def.startAt * path.length + 14);
  const half = path.def.width / 2 + path.def.verge;
  const side = -1;
  const reach = half + 9;
  const main = crane(reach, 16, yellow, dark);
  // tower beside the road, the jib (local +X) pointing across it
  main.root.position.set(start.x + start.rx * side * reach, 0, start.z + start.rz * side * reach);
  // local +X turned by yaw θ is (cos θ, -sin θ) in x, z: point it back at the road's centre
  main.root.rotation.y = Math.atan2(side * start.rz, -side * start.rx);
  const cable = new Mesh(new CylinderGeometry(0.06, 0.06, 5, 4), dark);
  cable.position.y = -2.5;
  const magnet = new Mesh(new CylinderGeometry(1.8, 1.8, 0.7, 14), new MeshStandardMaterial({ color: 0x3a3c44, flatShading: true, metalness: 0.4, roughness: 0.5 }));
  magnet.position.y = -5.3;
  magnet.castShadow = true;
  const band = new Mesh(new CylinderGeometry(1.85, 1.85, 0.18, 14), new MeshStandardMaterial({ color: 0xe23d3d, flatShading: true }));
  band.position.y = -5.1;
  main.hook.add(cable, magnet, band);
  group.add(main.root);

  const back = crane(22, 20, yellow, dark);
  const bp = spot(26);
  if (bp) {
    back.root.position.set(bp.x, 0, bp.z);
    back.root.rotation.y = a.rand() * Math.PI * 2;
    const hookLine = new Mesh(new CylinderGeometry(0.06, 0.06, 8, 4), dark);
    hookLine.position.y = -4;
    const hanging = new Mesh(crushedCar(), new MeshStandardMaterial({ color: 0x8a3b2a, flatShading: true }));
    hanging.position.y = -9;
    back.hook.add(hookLine, hanging);
    group.add(back.root);
  }

  return {
    update(time: number) {
      main.hook.rotation.z = Math.sin(time * 0.8) * 0.05;
      main.hook.rotation.x = Math.sin(time * 0.55) * 0.04;
      back.hook.rotation.z = Math.sin(time * 0.6 + 1) * 0.06;
      back.root.rotation.y += 0.0008;
    },
  };
}
