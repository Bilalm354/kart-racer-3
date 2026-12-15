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

  it('adds up race times; a racer missing a time has no total', () => {
    const gp = new GrandPrix(['a', 'b']);
    gp.setResult(['you', 'Pip'], { you: 60_000, Pip: null });
    expect(gp.standings().map((r) => [r.key, r.totalMs])).toEqual([['you', 60_000], ['Pip', null]]);
    // a refreshed preview once Pip finishes
    gp.setResult(['you', 'Pip'], { you: 60_000, Pip: 62_000 });
    expect(gp.totalOf('Pip')).toBe(62_000);
    gp.next();
    expect(gp.racesOf('you')).toEqual([60_000]);
    gp.setResult(['Pip', 'you'], { Pip: 50_000, you: 51_000 });
    expect(gp.racesOf('you')).toEqual([60_000, 51_000]);
    // 17 points each: Pip won the latest race
    expect(gp.standings().map((r) => [r.key, r.totalMs])).toEqual([['Pip', 112_000], ['you', 111_000]]);
  });

  it('keeps a missing time missing once the GP moves on', () => {
    const gp = new GrandPrix(['a', 'b']);
    gp.setResult(['you', 'Rosa'], { you: 60_000, Rosa: null });
    gp.next();
    gp.setResult(['Rosa', 'you'], { Rosa: 40_000, you: 41_000 });
    expect(gp.racesOf('Rosa')).toEqual([null, 40_000]);
    expect(gp.totalOf('Rosa')).toBeNull();
    expect(gp.totalOf('you')).toBe(101_000);
  });
});
