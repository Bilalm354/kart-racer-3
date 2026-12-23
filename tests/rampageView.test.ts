import { describe, expect, it } from 'vitest';
import { RAMPAGE } from '../src/sim/rampage';
import { addPop, bonusText, clockFill, clockText, medalFor, MEDALS, nextTarget, pendingPoints, pointsText, popFrame, popLands, POINTS_POP, type PointsPop, RAMPAGE_VIEW, rampageFacts, takedownText, tumble } from '../src/rampage/rampageView';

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
    // a long streak keeps moving on instead of repeating TRIPLE
    expect(takedownText(4, 'spin')).toBe('QUAD TAKEDOWN!');
    expect(takedownText(5, 'wall')).toBe('WRECKING SPREE!');
    expect(takedownText(7, 'spin')).toBe('7 IN A ROW!');
    expect(takedownText(8, 'spin')).toBe('UNSTOPPABLE!');
    expect(takedownText(20, 'spin')).toBe('SCRAPYARD LEGEND!');
    expect(takedownText(23, 'wall')).toBe('23 IN A ROW!');
  });

  it('the clock reads whole seconds, then tenths under 10 s, and zero only at the end', () => {
    expect([65, 30, 29.4, 10, 9.99, 9.31, 1 / 60, 0].map(clockText)).toEqual(['1:05', '0:30', '0:30', '0:10', '0:10', '9.4', '0.1', '0.0']);
  });

  it('says what a takedown put on the clock', () => {
    expect([2, 0.5, 0.5 + 0.2, 0.1 + 0.2, 0].map(bonusText)).toEqual(['+2 SEC', '+0.5 SEC', '+0.7 SEC', '+0.3 SEC', '']);
  });

  it('the bar under the clock drains from a full clock, and in overtime with the chain', () => {
    expect([45, 30, 15, 0].map((s) => clockFill(s, false))).toEqual([1, 1, 0.5, 0]);
    expect([RAMPAGE.chainWindow, RAMPAGE.chainWindow / 2, 0].map((s) => clockFill(s, true))).toEqual([1, 0.5, 0]);
  });
});

describe('Rampage medals and the score to chase', () => {
  it('medals at fixed scores, and how far the next one is', () => {
    const [bronze, silver, gold] = MEDALS.map((m) => m.points) as [number, number, number];
    expect(medalFor(bronze - 1)).toEqual({ medal: null, next: { medal: 'bronze', need: 1 } });
    expect(medalFor(bronze)).toEqual({ medal: 'bronze', next: { medal: 'silver', need: silver - bronze } });
    expect(medalFor(gold + 50)).toEqual({ medal: 'gold', next: null });
  });

  it('chases your best first, then the next one up the board', () => {
    const board = [{ name: 'Ada', score: 90 }, { name: 'Bo', score: 40 }, { name: 'Cy', score: 12 }];
    expect(nextTarget(0, 30, board)).toEqual({ name: null, score: 30 });
    expect(nextTarget(30, 30, board)).toEqual({ name: null, score: 30 });
    expect(nextTarget(31, 30, board)).toMatchObject({ name: 'Bo' });
    expect(nextTarget(0, null, board)).toMatchObject({ name: 'Cy' });
    expect(nextTarget(91, 30, board)).toBeNull();
    expect(nextTarget(0, null, [])).toBeNull();
  });
});

describe('Rampage step words', () => {
  it('facts line and best', () => {
    expect(rampageFacts()).toBe('30 s · wrecks add time · last 10 s count double');
    expect(pointsText(null)).toBe('no run yet');
    expect(pointsText(1)).toBe('1 point');
    expect(pointsText(31)).toBe('31 points');
  });
});

describe('points pop', () => {
  it('a quick double is one "+3", and POINTS holds it back until it lands', () => {
    const pops: PointsPop[] = [];
    addPop(pops, 1, 1, 100, 400);
    pops[0]!.t = 0.1;
    addPop(pops, 2, 2, 300, 300);
    expect(pops).toHaveLength(1);
    expect(pops[0]!.points).toBe(3);
    expect(pops[0]!.chain).toBe(2);
    expect(pendingPoints(pops)).toBe(3);
    pops[0]!.t = popLands;
    expect(pendingPoints(pops)).toBe(0);
  });

  it('a takedown after the last one has started flying gets its own pop', () => {
    const pops: PointsPop[] = [];
    addPop(pops, 1, 1, 100, 400);
    pops[0]!.t = POINTS_POP.rise + 0.05;
    addPop(pops, 4, 2, 100, 400);
    expect(pops.map((p) => p.points)).toEqual([1, 4]);
    expect(pendingPoints(pops)).toBe(5);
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
