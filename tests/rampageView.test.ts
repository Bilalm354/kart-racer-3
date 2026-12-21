import { describe, expect, it } from 'vitest';
import { RAMPAGE, rampageSteps } from '../src/sim/rampage';
import { addPop, chainLeft, clockText, pendingPoints, pointsText, popFrame, popLands, POINTS_POP, type PointsPop, RAMPAGE_VIEW, rampageFacts, takedownText, tumble } from '../src/rampage/rampageView';

describe('Rampage look (render side only)', () => {
  it('a wreck flies high, rolls over and lands on its side before it respawns', () => {
    const start = tumble(RAMPAGE.respawn, 1);
    expect(start.y).toBeCloseTo(0);
    const mid = tumble(RAMPAGE.respawn - RAMPAGE_VIEW.flip / 2, 1);
    expect(mid.y).toBeGreaterThan(6);
    const landed = tumble(0.3, 1);
    expect(landed.y).toBeLessThan(0.5);
    // a quarter past a full roll: on its side
    expect(Math.abs(landed.roll % (Math.PI * 2))).toBeCloseTo(Math.PI / 2, 0);
    expect(tumble(0.3, -1).roll).toBeLessThan(0);
    expect(tumble(0, 1)).toEqual({ y: 0, roll: 0, pitch: 0, yaw: 0 });
  });

  it('callouts: the chain wins over how it happened', () => {
    expect(takedownText(1, 'spin')).toBe('TAKEDOWN!');
    expect(takedownText(1, 'wall')).toBe('WALL TAKEDOWN!');
    expect(takedownText(2, 'wall')).toBe('DOUBLE TAKEDOWN!');
    expect(takedownText(3, 'spin')).toBe('TRIPLE TAKEDOWN!');
  });

  it('the clock counts down from 1:30 and reads 0:00 only at the end', () => {
    const total = rampageSteps(1 / 60);
    expect(clockText(0, total, 1 / 60)).toBe('1:30');
    expect(clockText(total - 47 * 60, total, 1 / 60)).toBe('0:47');
    expect(clockText(total - 1, total, 1 / 60)).toBe('0:01');
    expect(clockText(total, total, 1 / 60)).toBe('0:00');
  });

  it('the chain pill shows for the chain window after a takedown', () => {
    expect(chainLeft(0, -1e9, 10)).toBe(0);
    expect(chainLeft(2, 10, 11)).toBeCloseTo(RAMPAGE.chainWindow - 1);
    expect(chainLeft(2, 10, 10 + RAMPAGE.chainWindow + 1)).toBe(0);
  });
});

describe('Rampage step words', () => {
  it('facts line and best', () => {
    expect(rampageFacts('Scrapyard', 2435.8)).toBe('Scrapyard · 2436 m · 127 CPU karts to wreck');
    expect(pointsText(null)).toBe('no run yet');
    expect(pointsText(1)).toBe('1 point');
    expect(pointsText(31)).toBe('31 points');
  });
});

describe('points pop', () => {
  it('a quick double is one "+3", and POINTS holds it back until it lands', () => {
    const pops: PointsPop[] = [];
    addPop(pops, 1, 100, 400);
    pops[0]!.t = 0.1;
    addPop(pops, 2, 300, 300);
    expect(pops).toHaveLength(1);
    expect(pops[0]!.points).toBe(3);
    expect(pops[0]!.chain).toBe(2);
    expect(pendingPoints(pops)).toBe(3);
    pops[0]!.t = popLands;
    expect(pendingPoints(pops)).toBe(0);
  });

  it('a takedown after the last one has started flying gets its own pop', () => {
    const pops: PointsPop[] = [];
    addPop(pops, 1, 100, 400);
    pops[0]!.t = POINTS_POP.rise + 0.05;
    addPop(pops, 2, 100, 400);
    expect(pops.map((p) => p.points)).toEqual([1, 2]);
    expect(pendingPoints(pops)).toBe(3);
  });

  it('stays where the hit was while it rises, then lands on POINTS', () => {
    const p: PointsPop = { points: 1, chain: 1, t: 0, x: 200, y: 500 };
    const target = { x: 190, y: 60 };
    p.t = POINTS_POP.rise;
    const top = popFrame(p, target);
    expect(top.x).toBe(200);
    expect(top.y).toBeCloseTo(500 - POINTS_POP.lift);
    p.t = popLands;
    const end = popFrame(p, target);
    expect(end).toMatchObject({ x: 190, y: 60, visible: false });
  });
});
