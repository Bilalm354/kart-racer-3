import { describe, expect, it } from 'vitest';
import { TRACKS } from '../src/track/tracks';
import { TrackPath } from '../src/track/trackPath';
import { dailyTrack } from '../src/track/daily';
import { nextCorner, tightCorners, TIGHT_RADIUS } from '../src/ui/trackMap';

describe('track map: tight corners', () => {
  const defs = [...TRACKS, dailyTrack('2026-12-17').def];
  for (const def of defs) {
    it(`${def.id}: every hairpin is one span, and spans don't overlap`, () => {
      const path = new TrackPath(def);
      const spans = tightCorners(path);
      // every track has at least two hairpins (track.test.ts / dailyProblem)
      expect(spans.length).toBeGreaterThanOrEqual(def.id.startsWith('daily') ? 1 : 2);
      for (const c of spans) expect(c.end).toBeGreaterThanOrEqual(c.start);
      for (let i = 1; i < spans.length; i++) expect(spans[i]!.start).toBeGreaterThan(spans[i - 1]!.end);
      // every tight sample is inside a span
      for (const p of path.samples) {
        if (Math.abs(p.curvature) <= 1 / TIGHT_RADIUS) continue;
        const inside = spans.some((c) => (p.s >= c.start && p.s <= c.end) || (p.s + path.length >= c.start && p.s + path.length <= c.end));
        expect(inside).toBe(true);
      }
    });
  }

  it('lights the corner you are in, else the next one within reach', () => {
    const spans = [
      { start: 100, end: 150 },
      { start: 600, end: 640 },
      { start: 950, end: 1020 }, // across the line of a 1000 m lap
    ];
    expect(nextCorner(spans, 120, 1000)).toBe(0); // in it
    expect(nextCorner(spans, 160, 1000)).toBe(-1); // 440 m to the next: too far
    expect(nextCorner(spans, 400, 1000)).toBe(1);
    expect(nextCorner(spans, 10, 1000)).toBe(2); // still in the one across the line
    expect(nextCorner(spans, 30, 1000)).toBe(0);
    expect(nextCorner(spans, 800, 1000)).toBe(2);
  });
});
