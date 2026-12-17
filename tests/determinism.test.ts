import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as D from '../src/core/detMath';

/**
 * The server re-simulates replays recorded in any browser, so the simulation
 * must compute the same bits on every JS engine (see src/core/detMath.ts).
 */
const SIM_FILES = [
  ...readdirSync(new URL('../src/sim/', import.meta.url)).map((f) => `src/sim/${f}`),
  'src/core/physics.ts',
  'src/track/trackPath.ts',
  'src/track/walls.ts',
  'src/track/pads.ts',
  'src/track/racingLine.ts',
  'src/track/tracks.ts',
  'src/track/daily.ts',
  'src/track/scrapyard.ts',
];

describe('cross-engine determinism', () => {
  it.each(SIM_FILES)('%s uses only exactly-specified maths and no three.js', (file) => {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    // engine-approximated in the spec; use core/detMath.ts
    expect(src).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|exp|expm1|log\w*|pow|hypot|cbrt|random)\b/);
    // `**` is implementation-approximated too
    expect(src).not.toMatch(/\*\*(?!\/)/);
    expect(src).not.toMatch(/from 'three'/);
  });
});

describe('deterministic maths', () => {
  // within a few ulps of the engine's own functions
  const close = (a: number, b: number, ulps = 4) => expect(Math.abs(a - b)).toBeLessThanOrEqual(ulps * Number.EPSILON * Math.max(1, Math.abs(b)));
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  it('matches Math closely over the ranges the game uses', () => {
    for (let i = 0; i < 20_000; i++) {
      const a = (rnd() - 0.5) * 400;
      close(D.sin(a), Math.sin(a));
      close(D.cos(a), Math.cos(a));
      const y = (rnd() - 0.5) * 10;
      const x = (rnd() - 0.5) * 10;
      close(D.atan2(y, x), Math.atan2(y, x));
      const u = rnd() * 2 - 1;
      close(D.asin(u), Math.asin(u));
      const e = -rnd() * 20;
      close(D.exp(e), Math.exp(e));
      const r = rnd();
      close(D.pow(r, 2.4), Math.pow(r, 2.4), 32);
      close(D.hypot(x, y), Math.hypot(x, y));
    }
  });

  it('handles the edge cases like Math', () => {
    for (const [y, x] of [[0, 1], [0, -1], [-0, -1], [1, 0], [-1, 0], [0, 0]] as const) {
      expect(D.atan2(y, x)).toBe(Math.atan2(y, x));
    }
    expect([D.sin(0), D.cos(0), D.exp(0), D.pow(0, 2.4), D.pow(1, 2.4), D.asin(1)]).toEqual([0, 1, 1, 0, 1, Math.PI / 2]);
  });
});
