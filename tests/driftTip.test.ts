import { describe, expect, it } from 'vitest';
import { DriftTip, driftTipText, firstHairpin, TIP_LEAD } from '../src/ui/driftTip';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';

describe('first-race drift tip', () => {
  it('finds a first hairpin on every track, past the grid', () => {
    for (const def of TRACKS) {
      const path = new TrackPath(def);
      const s = firstHairpin(path);
      expect(s, def.id).not.toBeNull();
      expect(s!).toBeGreaterThan(TIP_LEAD / 2);
      expect(s!).toBeLessThan(path.length);
    }
  });

  const path = new TrackPath(TRACKS[0]!);
  const hp = firstHairpin(path)!;

  it('shows once as the hairpin comes up, then goes', () => {
    const tip = new DriftTip();
    tip.reset(path, true);
    expect(tip.update(10, false, 1 / 60)).toBe(false);
    expect(tip.showing).toBe(false);
    // coming up to it: shows, and says to save that it was shown
    expect(tip.update(hp - TIP_LEAD + 1, false, 1 / 60)).toBe(true);
    expect(tip.showing).toBe(true);
    expect(tip.update(hp - TIP_LEAD + 2, false, 1 / 60)).toBe(false);
    // starting a drift clears it
    tip.update(hp - 10, true, 1 / 60);
    expect(tip.showing).toBe(false);
    expect(tip.update(hp - 5, false, 1 / 60)).toBe(false);
    expect(tip.showing).toBe(false);
  });

  it('never shows to someone who had it, or who drifts before the hairpin', () => {
    const had = new DriftTip();
    had.reset(path, false);
    expect(had.update(hp - 10, false, 1 / 60)).toBe(false);
    expect(had.showing).toBe(false);
    const drifter = new DriftTip();
    drifter.reset(path, true);
    // counted as done (true: save it) without ever showing
    expect(drifter.update(20, true, 1 / 60)).toBe(true);
    expect(drifter.update(hp - 10, false, 1 / 60)).toBe(false);
    expect(drifter.showing).toBe(false);
  });

  it('times out', () => {
    const tip = new DriftTip();
    tip.reset(path, true);
    tip.update(hp - TIP_LEAD + 1, false, 1 / 60);
    for (let i = 0; i < 60 * 5; i++) tip.update(hp - TIP_LEAD + 1, false, 1 / 60);
    expect(tip.showing).toBe(false);
  });

  it('says the right control', () => {
    expect(driftTipText(true)).toBe('Hold DRIFT + steer');
    expect(driftTipText(false)).toBe('Hold Space + steer');
  });
});
