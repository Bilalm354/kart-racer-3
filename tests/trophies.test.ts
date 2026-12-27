import { describe, expect, it } from 'vitest';
import { nextCup, trophyFor, trophyOf, withTrophy, type Trophies } from '../src/ui/trophies';

describe('trophies', () => {
  it('gold, silver, bronze for the top three', () => {
    expect([1, 2, 3, 4, 8, 0].map(trophyFor)).toEqual(['gold', 'silver', 'bronze', null, null, null]);
  });

  it('keeps the best, per cup and difficulty', () => {
    let t: Trophies = {};
    t = withTrophy(t, 'coast', 'hard', 'silver');
    expect(withTrophy(t, 'coast', 'hard', 'bronze')).toBe(t);
    expect(withTrophy(t, 'coast', 'hard', null)).toBe(t);
    t = withTrophy(t, 'coast', 'hard', 'gold');
    expect(trophyOf(t, 'coast', 'hard')).toBe('gold');
    expect(trophyOf(t, 'coast', 'easy')).toBeNull();
    expect(trophyOf(t, 'ember', 'hard')).toBeNull();
  });

  it('offers the next cup without a gold at that level, wrapping round', () => {
    let t: Trophies = { 'coast:easy': 'gold' };
    expect(nextCup(t, 'classic', 'easy')).toBe('ember');
    expect(nextCup(t, 'summit', 'easy')).toBe('classic');
    for (const c of ['classic', 'ember', 'summit']) t = withTrophy(t, c, 'easy', 'gold');
    expect(nextCup(t, 'coast', 'easy')).toBeNull();
    expect(nextCup(t, 'coast', 'hard')).toBe('ember');
  });
});
