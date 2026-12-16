import { describe, expect, it } from 'vitest';
import { aheadOf, namesOf, newlyAhead, passed } from '../src/ui/dailyRivals';

const r = (name: string, totalMs: number) => ({ name, totalMs });
const board = [r('Ada', 26000), r('Bo', 27000), r('Me', 28000), r('Cy', 29000), r('Di', 30000)];
const me = r('me', 28000);

describe('daily rivals', () => {
  it('passed: only rows between the new and the old time, closest first', () => {
    expect(passed(board, me, 31000).map((x) => x.name)).toEqual(['Cy', 'Di']);
    expect(passed(board, me, 29500).map((x) => x.name)).toEqual(['Cy']);
    expect(passed(board, me, null)).toEqual([]);
    expect(passed(board, me, 28000)).toEqual([]);
  });
  it('newlyAhead: rows ahead now that were not in the snapshot, closest first', () => {
    const seen = aheadOf([r('Ada', 26000), r('Me', 28000)], me);
    expect(newlyAhead(board, me, seen).map((x) => x.name)).toEqual(['Bo']);
    // a better time by someone already ahead is a new row
    expect(newlyAhead([r('Ada', 25000), ...board.slice(1)], me, aheadOf(board, me)).map((x) => x.name)).toEqual(['Ada']);
    expect(newlyAhead(board, me, aheadOf(board, me))).toEqual([]);
  });
  it('names', () => {
    expect(namesOf([r('Ada', 1)])).toBe('Ada');
    expect(namesOf([r('Ada', 1), r('Bo', 2)])).toBe('Ada and Bo');
    expect(namesOf([r('Ada', 1), r('Bo', 2), r('Cy', 3)])).toBe('Ada and 2 others');
  });
});
