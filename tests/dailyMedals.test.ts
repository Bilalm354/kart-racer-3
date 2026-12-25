import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/sim/kartPhysics';
import { autopilotLap, dailyTrack } from '../src/track/daily';
import { SAVED_DAILIES } from '../src/track/dailySaved';
import { TrackPath } from '../src/track/trackPath';
import { dailyMedalFor, dailyMedalNextText, dailyMedals, medalTargetText } from '../src/ui/dailyMedals';

describe('daily medals', () => {
  it('computes whole-second ascending-prestige targets and formats them', () => {
    const [bronze, silver, gold] = dailyMedals(954.44);
    expect(bronze.medal).toBe('bronze');
    expect(silver.medal).toBe('silver');
    expect(gold.medal).toBe('gold');
    expect(gold.ms).toBeLessThan(silver.ms);
    expect(silver.ms).toBeLessThan(bronze.ms);
    expect(bronze.ms % 1000).toBe(0);
    expect(silver.ms % 1000).toBe(0);
    expect(gold.ms % 1000).toBe(0);
    expect(medalTargetText(gold.ms)).toBe('0:34');
    expect(medalTargetText(silver.ms)).toBe('0:41');
    expect(medalTargetText(bronze.ms)).toBe('0:48');
    expect(medalTargetText(64_000)).toBe('1:04');
  });

  it('handles exact ties, 1 ms over, and never prints 0.00 s to next medal', () => {
    const len = 954.44;
    const [bronze, silver, gold] = dailyMedals(len);
    expect(dailyMedalFor(gold.ms, len)).toEqual({ medal: 'gold', next: null });
    expect(dailyMedalNextText(null)).toBe('');

    const justOverGold = dailyMedalFor(gold.ms + 1, len);
    expect(justOverGold.medal).toBe('silver');
    expect(justOverGold.next).toEqual({ medal: 'gold', targetMs: gold.ms, needMs: 1 });
    expect(dailyMedalNextText(justOverGold.next)).toBe('0.01 s to gold');

    expect(dailyMedalFor(silver.ms, len).medal).toBe('silver');
    expect(dailyMedalFor(silver.ms + 1, len).medal).toBe('bronze');
    expect(dailyMedalFor(bronze.ms, len).medal).toBe('bronze');

    const overBronze = dailyMedalFor(bronze.ms + 1230, len);
    expect(overBronze.medal).toBeNull();
    expect(dailyMedalNextText(overBronze.next)).toBe('1.23 s to bronze');
  });

  it('calibrates 24 Dec so "Player" (31.583 s) clears gold and full grass misses bronze', () => {
    const len = new TrackPath(dailyTrack('2026-12-24').def).length;
    expect(dailyMedalFor(31_583, len).medal).toBe('gold');
    const grassMs = (len / (TUNING.maxSpeed * TUNING.grassSpeedFactor)) * 1000;
    expect(dailyMedalFor(grassMs, len).medal).toBeNull();
  });

  it('works across all saved dailies and 10 generated dates', () => {
    const dates = [
      ...Object.keys(SAVED_DAILIES),
      '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29',
      '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ];
    for (const date of dates) {
      const path = new TrackPath(dailyTrack(date).def);
      const [bronze, silver, gold] = dailyMedals(path.length);
      expect(gold.ms).toBeLessThan(silver.ms);
      expect(silver.ms).toBeLessThan(bronze.ms);
      const grip = autopilotLap(path, false);
      expect(grip.ms).not.toBeNull();
      expect(dailyMedalFor(grip.ms!, path.length).medal).toBe('gold');
      const grassMs = (path.length / (TUNING.maxSpeed * TUNING.grassSpeedFactor)) * 1000;
      expect(grassMs).toBeGreaterThan(bronze.ms);
    }
  });
});
