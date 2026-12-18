import {
  BackSide, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, IcosahedronGeometry,
  InstancedMesh, Mesh, MeshStandardMaterial, Object3D, PlaneGeometry, ShaderMaterial, SphereGeometry, type Vector3,
} from 'three';
import type { TrackPath } from '../track/trackPath';
import { disposeObject3D } from './dispose';
import { seededRandom } from '../sim/items';
import { addAlpineProps, type Snowfall } from './alpineScenery';
import { addCanyonProps } from './canyonScenery';
import { addJungleProps } from './jungleScenery';
import { addBeachProps } from './beachScenery';
import { addVolcanoProps, type Smoke } from './volcanoScenery';
import { addAutumnProps } from './autumnScenery';
import { addScrapyardProps, type CraneSway } from './scrapyardScenery';

function skyDome(top: number, horizon: number): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new Color(top) },
      horizon: { value: new Color(horizon) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 horizon;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        gl_FragColor = vec4(mix(horizon, top, pow(h, 0.55)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new Mesh(new SphereGeometry(900, 24, 12), mat);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  return dome;
}

export interface Scenery {
  group: Group;
  update(time: number, camera: Vector3): void;
  dispose(): void;
}

export function buildScenery(path: TrackPath, lowDetail: boolean): Scenery {
  const def = path.def;
  const group = new Group();
  const rand = seededRandom(1337);

  group.add(skyDome(def.palette.sky, def.palette.horizon));

  // Ground
  const ground = new Mesh(
    new PlaneGeometry(1600, 1600),
    new MeshStandardMaterial({
      color: def.palette.grass,
      roughness: 1,
      // push the ground back in the depth buffer so the road never flickers into it
      polygonOffset: true,
      polygonOffsetFactor: 4,
      polygonOffsetUnits: 16,
    }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.05;
  ground.receiveShadow = true;
  group.add(ground);

  // Everything is laid out around the track's bounding box.
  const xs = path.samples.map((p) => p.x);
  const zs = path.samples.map((p) => p.z);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const spanX = Math.max(...xs) - Math.min(...xs) + 200;
  const spanZ = Math.max(...zs) - Math.min(...zs) + 200;
  ground.position.x = cx;
  ground.position.z = cz;

  function addMeadowProps() {
    // Trees: scattered around, but never on or right next to the track.
    const treeSpots: { x: number; z: number; s: number }[] = [];
    const wanted = lowDetail ? 160 : 320;
    for (let tries = 0; treeSpots.length < wanted && tries < 6000; tries++) {
      const x = cx + (rand() - 0.5) * spanX;
      const z = cz + (rand() - 0.5) * spanZ;
      const p = path.project(x, z);
      if (tooClose(p.lateral)) continue;
      treeSpots.push({ x, z, s: 0.7 + rand() * 0.9 });
    }
    const trunkGeo = new CylinderGeometry(0.35, 0.5, 2.4, 5);
    trunkGeo.translate(0, 1.2, 0);
    const leafGeo = new ConeGeometry(2.2, 5.5, 6);
    leafGeo.translate(0, 4.8, 0);
    const trunks = new InstancedMesh(
      trunkGeo,
      new MeshStandardMaterial({ color: 0x8a5a3b, flatShading: true }),
      treeSpots.length,
    );
    const leaves = new InstancedMesh(
      leafGeo,
      new MeshStandardMaterial({ flatShading: true, roughness: 0.9 }),
      treeSpots.length,
    );
    const greens = [0x2f9e57, 0x3fb36a, 0x248a4c, 0x58c16f].map((c) => new Color(c));
    const d = new Object3D();
    treeSpots.forEach((t, i) => {
      d.position.set(t.x, 0, t.z);
      d.rotation.set(0, rand() * Math.PI, 0);
      d.scale.setScalar(t.s);
      d.updateMatrix();
      trunks.setMatrixAt(i, d.matrix);
      leaves.setMatrixAt(i, d.matrix);
      leaves.setColorAt(i, greens[i % greens.length]!);
    });
    trunks.castShadow = leaves.castShadow = !lowDetail;
    group.add(trunks, leaves);

    // Rocks
    const rocks = new InstancedMesh(
      new DodecahedronGeometry(1, 0),
      new MeshStandardMaterial({ color: 0x9aa0a8, flatShading: true }),
      40,
    );
    for (let i = 0; i < 40; i++) {
      let x = 0;
      let z = 0;
      for (let k = 0; k < 20; k++) {
        x = cx + (rand() - 0.5) * spanX;
        z = cz + (rand() - 0.5) * spanZ;
        if (!tooClose(path.project(x, z).lateral)) break;
      }
      d.position.set(x, 0.2, z);
      d.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      d.scale.set(1 + rand() * 1.5, 0.6 + rand(), 1 + rand() * 1.5);
      d.updateMatrix();
      rocks.setMatrixAt(i, d.matrix);
    }
    group.add(rocks);

    // Mountains on the horizon
    const mountainMat = new MeshStandardMaterial({ flatShading: true, roughness: 1 });
    const mountains = new InstancedMesh(new ConeGeometry(1, 1, 5), mountainMat, 26);
    const mountainColors = [0x7f9cc2, 0x8fb0d4, 0x6e8bb3].map((c) => new Color(c));
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + rand() * 0.2;
      const r = 600 + rand() * 120;
      const h = 90 + rand() * 120;
      d.position.set(cx + Math.cos(a) * r, h / 2 - 5, cz + Math.sin(a) * r);
      d.rotation.set(0, rand() * Math.PI, 0);
      d.scale.set(110 + rand() * 80, h, 110 + rand() * 80);
      d.updateMatrix();
      mountains.setMatrixAt(i, d.matrix);
      mountains.setColorAt(i, mountainColors[i % 3]!);
    }
    group.add(mountains);
  }

  const minClear = def.width / 2 + def.verge + 4;
  // an open infield (the Paddock) has its own things inside the loop: trees only outside it (right of travel)
  const tooClose = (lateral: number) => (def.openInfield ? lateral < minClear : Math.abs(lateral) < minClear);
  const area = { cx, cz, spanX, spanZ, minClear, rand, lowDetail };
  let snow: Snowfall | null = null;
  let smoke: Smoke | null = null;
  let crane: CraneSway | null = null;
  if (def.theme === 'beach') {
    addBeachProps(group, path, area);
  } else if (def.theme === 'volcano') {
    smoke = addVolcanoProps(group, path, area);
  } else if (def.theme === 'scrapyard') {
    crane = addScrapyardProps(group, path, area);
  } else if (def.theme === 'autumn') {
    addAutumnProps(group, path, area);
  } else if (def.theme === 'canyon') {
    addCanyonProps(group, path, area);
  } else if (def.theme === 'jungle') {
    addJungleProps(group, path, area);
  } else if (def.theme === 'alpine') {
    snow = addAlpineProps(group, path, area);
  } else {
    addMeadowProps();
  }

  // Clouds
  const clouds = new Group();
  clouds.position.set(cx, 0, cz);
  const cloudMat = new MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1, emissive: 0x99aabb });
  const puff = new IcosahedronGeometry(1, 0);
  for (let i = 0; i < 14; i++) {
    const cloud = new Group();
    const parts = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < parts; k++) {
      const m = new Mesh(puff, cloudMat);
      m.position.set(k * 9 - parts * 4, rand() * 3, rand() * 6);
      m.scale.setScalar(7 + rand() * 6);
      cloud.add(m);
    }
    const a = rand() * Math.PI * 2;
    const r = 200 + rand() * 260;
    cloud.position.set(Math.cos(a) * r, 80 + rand() * 50, Math.sin(a) * r);
    clouds.add(cloud);
  }
  group.add(clouds);

  return {
    group,
    update(time: number, camera: Vector3) {
      clouds.rotation.y = time * 0.004;
      snow?.update(time, camera);
      smoke?.update(time);
      crane?.update(time);
    },
    dispose() {
      disposeObject3D(group);
    },
  };
}
