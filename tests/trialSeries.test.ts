import { describe, expect, it } from 'vitest';
import { TrialSeries } from '../src/sim/trialSeries';

describe('Time Trial All tracks', () => {
  it('walks every track in order and adds up one total', () => {
    const s = new TrialSeries(['a', 'b', 'c']);
    expect(s.trackId).toBe('a');
    expect(s.next()).toBe(false); // a is not finished yet
    s.record({ trackId: 'a', lapTimes: [10_000, 9_000, 9_000] });
    expect(s.next()).toBe(true);
    s.record({ trackId: 'b', lapTimes: [20_000, 19_000, 19_000] });
    s.record({ trackId: 'b', lapTimes: [1, 1, 1] }); // once per track
    expect(s.next()).toBe(true);
    expect(s.isLast).toBe(true);
    expect(s.done).toBe(false);
    s.record({ trackId: 'c', lapTimes: [5_000, 5_000, 5_000] });
    expect(s.done).toBe(true);
    expect(s.next()).toBe(false);
    expect(s.totalMs).toBe(28_000 + 58_000 + 15_000);
    expect(s.runs.map((r) => r.trackId)).toEqual(['a', 'b', 'c']);
  });

  it('ignores a run on the wrong track', () => {
    const s = new TrialSeries(['a', 'b']);
    s.record({ trackId: 'b', lapTimes: [1, 2, 3] });
    expect(s.runs).toHaveLength(0);
  });
});
