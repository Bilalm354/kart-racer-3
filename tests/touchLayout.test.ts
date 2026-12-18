import { describe, expect, it } from 'vitest';
import { TOUCH_GAP, hits, hudAreas, touchLayout, type Circle, type Insets } from '../src/ui/touchLayout';

// Phone browser viewports: [name, upright w, h, on its side w, h, notch].
const PHONES: [string, number, number, number, number, boolean][] = [
  ['iPhone SE 1st gen', 320, 568, 568, 320, false],
  ['iPhone SE 2022', 375, 553, 667, 375, false],
  ['iPhone 13', 390, 664, 750, 342, true],
  ['iPhone 15 Pro Max', 430, 739, 814, 380, true],
  ['Galaxy S24', 360, 780, 780, 360, false],
  ['Pixel 9', 360, 732, 732, 360, false],
  ['Pixel 8', 412, 839, 839, 412, false],
  ['Pixel 9 Pro XL', 448, 921, 921, 448, false],
  ['iPad mini', 744, 1133, 1133, 744, false],
];
const NOTCH_UP: Insets = { top: 47, right: 0, bottom: 34, left: 0 };
const NOTCH_SIDE: Insets = { top: 0, right: 47, bottom: 21, left: 47 };

const cases = PHONES.flatMap(([name, w, h, lw, lh, notch]) => [
  { name: `${name} upright`, w, h, safe: notch ? NOTCH_UP : undefined },
  { name: `${name} on its side`, w: lw, h: lh, safe: notch ? NOTCH_SIDE : undefined },
]);

const gap = (a: Circle, b: Circle) => Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;

describe('touch layout', () => {
  for (const { name, w, h, safe } of cases) {
    it(name, () => {
      const l = touchLayout(w, h, safe);
      const buttons = { drift: l.drift, boost: l.boost, look: l.look, brake: l.brake };
      const all = { stick: l.stick, ...buttons };
      // nothing overlaps anything (the stick included), with room between
      const names = Object.keys(all) as (keyof typeof all)[];
      for (let i = 0; i < names.length; i++)
        for (let j = i + 1; j < names.length; j++)
          expect(gap(all[names[i]!], all[names[j]!]), `${names[i]} vs ${names[j]}`).toBeGreaterThanOrEqual(TOUCH_GAP - 0.01);
      // everything on screen, inside the safe area and clear of the HUD (top bar, place, speedometer)
      const s = safe ?? { top: 0, right: 0, bottom: 0, left: 0 };
      for (const [k, c] of Object.entries(all)) {
        expect(c.x - c.r, k).toBeGreaterThanOrEqual(s.left);
        expect(c.x + c.r, k).toBeLessThanOrEqual(w - s.right);
        expect(c.y + c.r, k).toBeLessThanOrEqual(h - s.bottom);
        for (const r of hudAreas(w, h, safe)) expect(hits(c, r), `${k} vs HUD ${JSON.stringify(r)}`).toBe(false);
      }
      if (w > h) {
        // on its side: BOOST is left of DRIFT, LOOK BACK above BOOST
        expect(l.boost.x).toBeLessThan(l.drift.x);
        expect(l.look.y).toBeLessThan(l.boost.y);
      } else {
        // upright: the stick at least DRIFT's size, both equally far from their edges, BOOST above DRIFT, a
        // small LOOK BACK straight under the stick, its bottom level with DRIFT's
        expect(l.stick.r).toBeGreaterThanOrEqual(l.drift.r);
        expect(Math.abs(l.stick.x - l.stick.r - s.left - (w - s.right - l.drift.x - l.drift.r))).toBeLessThan(1);
        expect(l.boost.y).toBeLessThan(l.drift.y - l.drift.r);
        expect(l.boost.x).toBeGreaterThan(w / 2);
        expect(l.look.y).toBeGreaterThan(l.stick.y);
        expect(l.look.x).toBeGreaterThanOrEqual(l.stick.x);
        expect(l.look.x).toBeLessThan(l.stick.x + l.stick.r / 2);
        expect(l.look.y + l.look.r).toBeCloseTo(l.drift.y + l.drift.r);
        // stuck, BRAKE pops up on the right-hand side's free spot, not over LOOK BACK on the left
        expect(l.pop).toEqual(l.brake);
      }
      // bigger than the old fixed sizes (DRIFT 104, BOOST 84, LOOK 58 px; 88/70/50 on short screens)
      expect(l.drift.r * 2).toBeGreaterThanOrEqual(96);
      expect(l.boost.r * 2).toBeGreaterThanOrEqual(80);
      // the steering zone holds the whole stick
      expect(l.zone.right).toBeGreaterThanOrEqual(l.stick.x + l.stick.r);
      expect(l.zone.top).toBeLessThanOrEqual(l.stick.y - l.stick.r);
    });
  }

  it('the stick is the biggest control', () => {
    for (const { w, h, safe } of cases) {
      const l = touchLayout(w, h, safe);
      expect(l.stick.r).toBeGreaterThanOrEqual(Math.max(l.drift.r, l.boost.r, l.look.r, l.brake.r));
    }
    // and clearly bigger than DRIFT in the browser on every phone, either way up
    for (const [, w, h, lw, lh] of PHONES) {
      for (const [a, b] of [[w, h], [lw, lh]] as const) {
        const l = touchLayout(a, b);
        expect(l.stick.r, `${a}x${b}`).toBeGreaterThan(l.drift.r * 1.1);
      }
    }
  });

  it('grows with the phone', () => {
    expect(touchLayout(430, 739).drift.r).toBeGreaterThan(touchLayout(360, 780).drift.r);
  });
});
