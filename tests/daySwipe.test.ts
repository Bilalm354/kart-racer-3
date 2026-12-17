import { describe, expect, it } from 'vitest';
import { dayAgo, dayDots } from '../src/ui/dailyFlow';

describe('daily board day cards', () => {
  it('names the day relative to today', () => {
    expect(dayAgo(0)).toBe('Today');
    expect(dayAgo(1)).toBe('Yesterday');
    expect(dayAgo(4)).toBe('4 days ago');
  });

  it('lights today as the right-most dot', () => {
    expect(dayDots(0, 3)).toEqual({ on: 2, dots: 3 });
    expect(dayDots(0, 30)).toEqual({ on: 6, dots: 7 });
  });

  it('keeps the lit dot in the middle of a long archive, and at the left for the first day', () => {
    expect(dayDots(10, 30)).toEqual({ on: 3, dots: 7 });
    expect(dayDots(29, 30)).toEqual({ on: 0, dots: 7 });
    expect(dayDots(0, 1)).toEqual({ on: 0, dots: 1 });
  });
});
