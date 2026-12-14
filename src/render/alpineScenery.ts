import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, ConeGeometry, DodecahedronGeometry, Group, InstancedMesh,
  MeshStandardMaterial, Object3D, Points, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackPath } from '../track/trackPath';
import type { Area } from './canyonScenery';

/** Three stacked cones: a fir. The snow is a second, slightly smaller set on top of each tier. */
function firGeometry(snow: boolean): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const r = 2.6 - i * 0.7;
    const h = 3.2 - i * 0.5;
    const cone = snow ? new ConeGeometry(r * 0.62, h * 0.45, 7) : new ConeGeometry(r, h, 7);
    cone.translate(0, 2 + i * 1.9 + (snow ? h * 0.32 : h / 2), 0);
    parts.push(cone.toNonIndexed());
  }
  if (!snow) {
    const trunk = new ConeGeometry(0.4, 2.4, 5);
    trunk.translate(0, 1.2, 0);
    parts.push(trunk.toNonIndexed());
  }
  return mergeGeometries(parts)!;
}

export interface Snowfall {
  points: Points;
  update(time: number, camera: Vector3): void;
}

/**
 * Light snow in a box that follows the camera, so it's dense where you look
 * and costs the same on any track. The fall is done in the vertex shader.
 */
function snowfall(count: number): Snowfall {
  const BOX = 90;
  const pos = new Float32Array(count * 3);
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = r() * BOX;
    pos[i * 3 + 1] = r() * 40;
    pos[i * 3 + 2] = r() * BOX;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, center: { value: new Vector3() } },
    vertexShader: /* glsl */ `
      uniform float time;
      uniform vec3 center;
      varying float vFade;
      void main() {
        float box = ${BOX.toFixed(1)};
        vec3 p = position;
        p.y = mod(p.y - time * 2.2, 40.0);
        p.x += sin(time * 0.7 + position.z * 0.3) * 1.2;
        // wrap the box round the camera
        p.x = center.x + mod(p.x - center.x + box * 0.5, box) - box * 0.5;
        p.z = center.z + mod(p.z - center.z + box * 0.5, box) - box * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = clamp(90.0 / d, 1.0, 6.0);
        vFade = smoothstep(box * 0.5, box * 0.2, length(p.xz - center.xz));
      }`,
    fragmentShader: /* glsl */ `
      varying float vFade;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.15, length(c)) * vFade * 0.85;
        gl_FragColor = vec4(vec3(1.0), a);
      }`,
  });
  const points = new Points(geo, mat);
  points.frustumCulled = false;
  return {
    points,
    update(time, camera) {
      mat.uniforms.time!.value = time;
      (mat.uniforms.center!.value as Vector3).copy(camera);
    },
  };
}

/** Snowy firs, drifts, rocks, snow-capped peaks and falling snow. */
export function addAlpineProps(group: Group, path: TrackPath, a: Area): Snowfall {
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

  // Firs, with snow on every tier
  const firCount = a.lowDetail ? 200 : 400;
  const firs = new InstancedMesh(firGeometry(false), new MeshStandardMaterial({ flatShading: true, roughness: 0.9 }), firCount);
  const caps = new InstancedMesh(firGeometry(true), new MeshStandardMaterial({ color: 0xf6f9ff, flatShading: true, roughness: 1 }), firCount);
  const greens = [0x1f5e46, 0x2a6e50, 0x184f3c, 0x2f7a5a].map((c) => new Color(c));
  let n = 0;
  for (let i = 0; i < firCount; i++) {
    const p = spot(0);
    if (!p) continue;
    d.position.set(p.x, 0, p.z);
    d.rotation.set(0, a.rand() * Math.PI * 2, 0);
    d.scale.setScalar(0.8 + a.rand() * 0.9);
    d.updateMatrix();
    firs.setMatrixAt(n, d.matrix);
    caps.setMatrixAt(n, d.matrix);
    firs.setColorAt(n, greens[n % greens.length]!);
    n++;
  }
  firs.count = caps.count = n;
  firs.castShadow = caps.castShadow = !a.lowDetail;
  group.add(firs, caps);

  // Snow drifts
  const drifts = new InstancedMesh(new SphereGeometry(1, 10, 6), new MeshStandardMaterial({ color: 0xf2f6fc, flatShading: true, roughness: 1 }), 40);
  for (let i = 0; i < 40; i++) {
    const p = spot(6) ?? { x: a.cx, z: a.cz };
    d.position.set(p.x, -0.6, p.z);
    d.rotation.set(0, a.rand() * 3, 0);
    d.scale.set(8 + a.rand() * 14, 1.5 + a.rand() * 2.5, 5 + a.rand() * 8);
    d.updateMatrix();
    drifts.setMatrixAt(i, d.matrix);
  }
  drifts.receiveShadow = true;
  group.add(drifts);

  // Rocks poking through the snow
  const rocks = new InstancedMesh(new DodecahedronGeometry(1, 0), new MeshStandardMaterial({ color: 0x6f7784, flatShading: true }), 50);
  for (let i = 0; i < 50; i++) {
    const p = spot(1) ?? { x: a.cx, z: a.cz };
    d.position.set(p.x, 0.3, p.z);
    d.rotation.set(a.rand() * 3, a.rand() * 3, a.rand() * 3);
    d.scale.set(1.2 + a.rand() * 2, 0.8 + a.rand() * 1.4, 1.2 + a.rand() * 2);
    d.updateMatrix();
    rocks.setMatrixAt(i, d.matrix);
  }
  rocks.castShadow = !a.lowDetail;
  group.add(rocks);

  // Peaks on the horizon: rock with a snow cap
  const peakGeo = new ConeGeometry(1, 1, 6);
  peakGeo.translate(0, 0.5, 0);
  const capGeo = new ConeGeometry(0.45, 0.42, 6);
  capGeo.translate(0, 0.79, 0);
  const peaks = new InstancedMesh(peakGeo, new MeshStandardMaterial({ flatShading: true, roughness: 1 }), 28);
  const snowCaps = new InstancedMesh(capGeo, new MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1, emissive: 0x8899aa }), 28);
  const rockColors = [0x5d6b82, 0x6c7a92, 0x51607a].map((c) => new Color(c));
  for (let i = 0; i < 28; i++) {
    const ang = (i / 28) * Math.PI * 2 + a.rand() * 0.2;
    const r = 600 + a.rand() * 140;
    const h = 160 + a.rand() * 170;
    d.position.set(a.cx + Math.cos(ang) * r, -5, a.cz + Math.sin(ang) * r);
    d.rotation.set(0, a.rand() * Math.PI, 0);
    d.scale.set(120 + a.rand() * 90, h, 120 + a.rand() * 90);
    d.updateMatrix();
    peaks.setMatrixAt(i, d.matrix);
    snowCaps.setMatrixAt(i, d.matrix);
    peaks.setColorAt(i, rockColors[i % 3]!);
  }
  group.add(peaks, snowCaps);

  const snow = snowfall(a.lowDetail ? 700 : 1500);
  group.add(snow.points);
  return snow;
}
