import { describe, expect, it } from 'vitest';
import { GrandPrix } from '../src/sim/grandPrix';

describe('GrandPrix', () => {
  it('walks every track in order', () => {
    const gp = new GrandPrix(['a', 'b', 'c']);
    expect(gp.trackId).toBe('a');
    expect(gp.next()).toBe(true);
    expect(gp.trackId).toBe('b');
    expect(gp.next()).toBe(true);
    expect(gp.isLast).toBe(true);
    expect(gp.next()).toBe(false);
    expect(gp.trackId).toBe('c');
  });

  it('adds points per place, previews before committing, ties go to the latest race', () => {
    const gp = new GrandPrix(['a', 'b']);
    gp.setResult(['you', 'Pip', 'Rosa', 'Bolt']);
    // a refreshed preview replaces, it doesn't add
    gp.setResult(['you', 'Pip', 'Rosa', 'Bolt']);
    expect(gp.standings().map((r) => [r.key, r.points])).toEqual([['you', 15], ['Pip', 12], ['Rosa', 10], ['Bolt', 8]]);
    gp.next();
    gp.setResult(['Pip', 'you', 'Bolt', 'Rosa']);
    const rows = gp.standings();
    expect(rows.map((r) => [r.key, r.points, r.gained])).toEqual([
      ['Pip', 27, 15],
      ['you', 27, 12],
      ['Bolt', 18, 10],
      ['Rosa', 18, 8],
    ]);
  });

  it('scores all eight places, every place worth more than the next', () => {
    const pts = [1, 2, 3, 4, 5, 6, 7, 8].map((p) => GrandPrix.pointsFor(p));
    expect(pts).toEqual([15, 12, 10, 8, 6, 4, 2, 1]);
    expect(GrandPrix.pointsFor(9)).toBe(0);
  });
});
