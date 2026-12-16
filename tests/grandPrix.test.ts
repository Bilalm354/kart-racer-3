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
    expect(gp.standings().map((r) => [r.key, r.points])).toEqual([['you', 10], ['Pip', 7], ['Rosa', 5], ['Bolt', 3]]);
    gp.next();
    gp.setResult(['Pip', 'you', 'Bolt', 'Rosa']);
    const rows = gp.standings();
    expect(rows.map((r) => [r.key, r.points, r.gained])).toEqual([
      ['Pip', 17, 10],
      ['you', 17, 7],
      ['Bolt', 8, 5],
      ['Rosa', 8, 3],
    ]);
  });
});
