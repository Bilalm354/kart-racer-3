import { describe, expect, it } from 'vitest';
import { judgeStart, START_BOOST, StartTimer } from '../src/sim/startBoost';

describe('rocket start', () => {
  it('grades a press by how close it is to GO', () => {
    expect(judgeStart(0).grade).toBe('perfect');
    expect(judgeStart(-0.1).grade).toBe('perfect');
    expect(judgeStart(0.1).grade).toBe('perfect');
    expect(judgeStart(-0.35).grade).toBe('good');
    expect(judgeStart(0.18).grade).toBe('good');
    expect(judgeStart(-1).grade).toBe('early');
    expect(judgeStart(0.5).grade).toBe('none');
    expect(judgeStart(null).grade).toBe('none');
    expect(judgeStart(0).boost).toBeGreaterThan(judgeStart(-0.35).boost);
    expect(judgeStart(-1).stall).toBeGreaterThan(0);
  });

  it('only the first press counts, so mashing does not help', () => {
    const t = new StartTimer();
    t.press(-2);
    t.press(0);
    expect(t.result(0)?.grade).toBe('early');
  });

  it('gives its verdict once, at the right moment', () => {
    const t = new StartTimer();
    expect(t.result(-0.5)).toBeNull();
    expect(t.result(0.1)).toBeNull(); // still waiting for a late press
    t.press(0.15);
    expect(t.result(0.15)?.grade).toBe('good');
    expect(t.result(0.3)).toBeNull();
  });

  it('no press means a normal start once the window closes', () => {
    const t = new StartTimer();
    expect(t.result(START_BOOST.latest + 0.01)?.grade).toBe('none');
  });
});
