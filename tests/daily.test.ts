import { describe, expect, it } from 'vitest';
import { hashString } from '../src/sim/items';
import {
  DAILY_LAUNCH, dailyArchive, dailyDate, dailyDef, dailyId, dailyLabel, dailyProblem, dailyTrack, isOpenDaily, todayUtc,
} from '../src/track/daily';
import { layoutPoints, TrackPath } from '../src/track/trackPath';

const day = (n: number) => new Date(Date.parse(`${DAILY_LAUNCH}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('daily track generator', () => {
  it('builds the same track for a date every time (frozen: changing it would move every past board)', () => {
    const shape = (d: string) => (hashString(JSON.stringify(dailyTrack(d).def)) >>> 0).toString(16);
    expect([shape(day(0)), shape(day(1)), shape(day(100))]).toEqual(FROZEN);
  });

  it('keeps every rule for a year of dates, quickly', () => {
    let slowest = 0;
    for (let n = 0; n < 365; n++) {
      const date = day(n);
      const t0 = performance.now();
      const t = dailyTrack(date);
      slowest = Math.max(slowest, performance.now() - t0);
      const def = t.def;
      const path = new TrackPath(def);
      expect(def.id).toBe(dailyId(date));
      expect(def.laps).toBe(1);
      expect(layoutPoints(def.layout!).gap, date).toBeLessThan(1);
      expect(dailyProblem(def, path), date).toBeNull();
      expect(path.length).toBeGreaterThan(1400);
      expect(path.length).toBeLessThan(2000);
      // busy, never boring: 6-9 named corners (plus the closing one)
      expect(t.corners.length).toBeGreaterThanOrEqual(6);
      const at = t.corners.map((c) => c.at);
      expect([...at].sort((a, b) => a - b), date).toEqual(at);
      // a long straight to boost on: the start straight
      expect((def.layout![0] as { straight: number }).straight).toBeGreaterThanOrEqual(120);
    }
    // a phone is a few times slower than this; once per day per device
    expect(slowest).toBeLessThan(400);
  }, 60_000);

  it('daily ids: real dates from launch to today, never ahead', () => {
    const now = Date.parse('2027-01-10T12:00:00Z');
    expect(todayUtc(now)).toBe('2027-01-10');
    expect(isOpenDaily(dailyId(DAILY_LAUNCH), now)).toBe(true);
    expect(isOpenDaily('daily-2027-01-10', now)).toBe(true);
    expect(isOpenDaily('daily-2027-01-11', now)).toBe(false);
    expect(isOpenDaily('daily-2026-12-15', now)).toBe(false);
    expect(isOpenDaily('daily-2027-02-30', now)).toBe(false);
    expect(isOpenDaily('meadow-loop', now)).toBe(false);
    expect(dailyDate('daily-2027-01-03')).toBe('2027-01-03');
    expect(dailyDef('daily-2027-13-01')).toBeUndefined();
    expect(dailyLabel('2027-01-03')).toBe('3 Jan');
    const archive = dailyArchive(now);
    expect(archive[0]).toBe('2027-01-10');
    expect(archive[archive.length - 1]).toBe(DAILY_LAUNCH);
    expect(archive).toHaveLength(26);
  });
});

// v2 (busier: 6-9 corners, 1-2 hairpins) replaced v1 on launch day, 2026-12-16, before any older board existed
const FROZEN = ['50035332', '270c1145', 'ee1b0ae7'];
