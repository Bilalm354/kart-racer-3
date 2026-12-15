import { describe, expect, it } from 'vitest';
import { computeCornerSigns } from '../src/track/cornerSigns';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';

describe('corner chevron signs', () => {
  it.each(TRACKS)('places outer-edge signs safely clear of road and verge on $name', (def) => {
    const path = new TrackPath(def);
    const signs = computeCornerSigns(path);
    expect(signs.length).toBeGreaterThanOrEqual(4);
    const minClear = def.width / 2 + def.verge;
    for (const s of signs) {
      expect(Math.sign(s.lateral)).toBe(s.turnDir);
      const proj = path.project(s.x, s.z);
      expect(Math.abs(proj.lateral)).toBeGreaterThan(minClear);
    }
  });
});
