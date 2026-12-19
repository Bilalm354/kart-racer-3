import { describe, expect, it } from 'vitest';
import { Group, InstancedMesh, Matrix4, Vector3, Quaternion } from 'three';
import { addScrapyardProps } from '../src/render/scrapyardScenery';
import { seededRandom } from '../src/sim/items';
import { SCRAPYARD } from '../src/track/scrapyard';
import { TrackPath } from '../src/track/trackPath';

describe('Scrapyard scenery', () => {
  const path = new TrackPath(SCRAPYARD);
  const xs = path.samples.map((p) => p.x);
  const zs = path.samples.map((p) => p.z);
  const area = {
    cx: (Math.min(...xs) + Math.max(...xs)) / 2,
    cz: (Math.min(...zs) + Math.max(...zs)) / 2,
    spanX: Math.max(...xs) - Math.min(...xs) + 200,
    spanZ: Math.max(...zs) - Math.min(...zs) + 200,
    minClear: SCRAPYARD.width / 2 + SCRAPYARD.verge + 4,
    rand: seededRandom(7),
    lowDetail: false,
  };
  const group = new Group();
  addScrapyardProps(group, path, area);

  // a hill or heap's base must stay off the road: its centre farther from the line than its radius plus half the road
  for (const name of ['scrap-hills', 'scrap-heaps']) {
    it(`keeps every ${name} off the road`, () => {
      const mesh = group.getObjectByName(name) as InstancedMesh;
      expect(mesh.count).toBeGreaterThan(0);
      const m = new Matrix4();
      const pos = new Vector3();
      const scale = new Vector3();
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        m.decompose(pos, new Quaternion(), scale);
        const radius = Math.max(scale.x, scale.z);
        const off = Math.abs(path.project(pos.x, pos.z).lateral);
        expect(off - radius).toBeGreaterThan(SCRAPYARD.width / 2 + SCRAPYARD.verge);
      }
    });
  }
});
