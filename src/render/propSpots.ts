import { Object3D, type InstancedMesh } from 'three';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';

/** A random spot in the area at least `extra` m further from the road than props must be, or null after 30 tries. */
export function spotter(path: TrackPath, a: Area) {
  return (extra: number) => {
    for (let k = 0; k < 30; k++) {
      const x = a.cx + (a.rand() - 0.5) * a.spanX;
      const z = a.cz + (a.rand() - 0.5) * a.spanZ;
      if (Math.abs(path.project(x, z).lateral) > a.minClear + extra) return { x, z };
    }
    return null;
  };
}

/**
 * Fill an instanced mesh with up to `count` props at free spots; `place` sets
 * the dummy's transform (position already at the spot, on the ground) and may
 * colour instance i. The mesh's count becomes the number placed.
 */
export function scatter(
  mesh: InstancedMesh, count: number, spot: (extra: number) => { x: number; z: number } | null, extra: number,
  place: (d: Object3D, i: number) => void,
) {
  const d = new Object3D();
  let n = 0;
  for (let i = 0; i < count; i++) {
    const p = spot(extra);
    if (!p) continue;
    d.position.set(p.x, 0, p.z);
    d.rotation.set(0, 0, 0);
    d.scale.setScalar(1);
    place(d, n);
    d.updateMatrix();
    mesh.setMatrixAt(n, d.matrix);
    n++;
  }
  mesh.count = n;
  return mesh;
}

/** A ring of big shapes on the horizon around the track. */
/** How far the track's centreline reaches from the area's centre, metres: horizon props go beyond it. */
export function trackReach(path: TrackPath, a: Area): number {
  let r = 0;
  for (const p of path.samples) r = Math.max(r, Math.hypot(p.x - a.cx, p.z - a.cz));
  return r;
}

export function horizonRing(
  mesh: InstancedMesh, count: number, a: Area, radius: [number, number], place: (d: Object3D, i: number) => void,
) {
  const d = new Object3D();
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + a.rand() * 0.15;
    const r = radius[0] + a.rand() * (radius[1] - radius[0]);
    d.position.set(a.cx + Math.cos(ang) * r, 0, a.cz + Math.sin(ang) * r);
    d.rotation.set(0, a.rand() * Math.PI, 0);
    d.scale.setScalar(1);
    place(d, i);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
  }
  return mesh;
}
