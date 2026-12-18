import { describe, expect, it } from 'vitest';
import { RAMPAGE, rampageSteps } from '../src/sim/rampage';
import { chainLeft, clockText, pointsText, RAMPAGE_VIEW, rampageFacts, takedownText, timeScale, tumble } from '../src/rampage/rampageView';

describe('Rampage look (render side only)', () => {
  it('slow-mo runs the sim at a fraction of the wall rate, never with reduced motion', () => {
    expect(timeScale(0.3, false)).toBe(RAMPAGE_VIEW.slowRate);
    expect(timeScale(0.3, true)).toBe(1);
    expect(timeScale(0, false)).toBe(1);
    expect(RAMPAGE_VIEW.slowRate).toBeLessThan(0.5);
  });

  it('a wreck hops, rolls over and lands on its side before it respawns', () => {
    const start = tumble(RAMPAGE.respawn, 1);
    expect(start.y).toBeCloseTo(0);
    const mid = tumble(RAMPAGE.respawn - RAMPAGE_VIEW.flip / 2, 1);
    expect(mid.y).toBeGreaterThan(1.5);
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
    expect(rampageFacts('Scrapyard', 1090.4, 3)).toBe('Scrapyard · 1090 m · 3 pinch points · 8 CPU karts to wreck');
    expect(pointsText(null)).toBe('no run yet');
    expect(pointsText(1)).toBe('1 point');
    expect(pointsText(31)).toBe('31 points');
  });
});
