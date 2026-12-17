import { describe, expect, it } from 'vitest';
import { hashString } from '../src/sim/items';
import {
  DAILY_LAUNCH, DAILY_V3_FROM, dailyArchive, dailyDate, dailyDef, dailyId, dailyLabel, dailyProblem, dailyTrack, dailyVersion, isOpenDaily, pacingProblem, todayUtc,
} from '../src/track/daily';
import { layoutPoints, TrackPath } from '../src/track/trackPath';

const day = (n: number) => new Date(Date.parse(`${DAILY_LAUNCH}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('daily track generator', () => {
  it('builds the same track for a date every time (frozen: changing it would move every past board)', () => {
    const shape = (d: string) => (hashString(JSON.stringify(dailyTrack(d).def)) >>> 0).toString(16);
    expect([shape(day(0)), shape(day(1)), shape(day(2)), shape(day(100))]).toEqual(FROZEN);
  });

  it('v2 until v3 starts', () => {
    expect(dailyVersion(day(1))).toBe(2);
    expect(dailyVersion(DAILY_V3_FROM)).toBe(3);
    expect(day(2)).toBe(DAILY_V3_FROM);
  });

  it('v2 dates keep every rule', () => {
    for (let n = 0; n < 2; n++) {
      const date = day(n);
      const t = dailyTrack(date);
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
  });

  it('v3 keeps every rule for a year of dates, quickly: short, no long straights, room after hairpins', () => {
    let slowest = 0;
    const themes = new Set<string>();
    for (let n = 2; n < 367; n++) {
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
      expect(pacingProblem(def.layout!), date).toBeNull();
      expect(path.length).toBeGreaterThan(820);
      expect(path.length).toBeLessThan(1180);
      expect(t.corners.length).toBeGreaterThanOrEqual(5);
      expect(t.corners.length).toBeLessThanOrEqual(7);
      const at = t.corners.map((c) => c.at);
      expect([...at].sort((a, b) => a - b), date).toEqual(at);
      // every straight is short; the start straight still has room for the rocket start and pads
      const straights = def.layout!.flatMap((p) => ('straight' in p ? [p.straight] : []));
      expect(Math.max(...straights.slice(1)), date).toBeLessThanOrEqual(60);
      expect(straights[0]).toBeGreaterThanOrEqual(55);
      expect(straights[0]).toBeLessThanOrEqual(80);
      themes.add(def.theme!);
    }
    // the three daily-only themes join the four from the fixed tracks
    expect([...themes].sort()).toEqual(['alpine', 'autumn', 'beach', 'canyon', 'jungle', 'meadow', 'volcano']);
    // a phone is a few times slower than this; once per day per device
    expect(slowest).toBeLessThan(400);
  }, 60_000);

  it('pacing: a straight after every hairpin, at most two tight corners in a row', () => {
    // 17 Dec 2026 (v2): a hairpin, 13 m, then a chicane
    expect(pacingProblem(dailyTrack('2026-12-17').def.layout!)).toBe('no straight after a hairpin');
    const ok = [{ straight: 60 }, { turn: 180, r: 17.5 }, { straight: 30 }, { turn: -55, r: 28 }, { straight: 5 }, { turn: 55, r: 28 }, { straight: 30 }, { turn: 180, r: 45 }];
    expect(pacingProblem(ok)).toBeNull();
    // a third tight corner straight after the chicane
    const three = [...ok.slice(0, 6), { straight: 10 }, { turn: 90, r: 36 }, { straight: 30 }, { turn: 90, r: 45 }];
    expect(pacingProblem(three)).toBe('too many tight corners in a row');
    // the run is counted round the loop, past the start straight too
    expect(pacingProblem([{ straight: 20 }, { turn: 90, r: 30 }, { straight: 5 }, { turn: 90, r: 30 }, { straight: 40 }, { turn: 180, r: 35 }])).toBe('too many tight corners in a row');
  });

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

// v2 (busier: 6-9 corners, 1-2 hairpins) replaced v1 on launch day, 2026-12-16, before any older board existed;
// v3 (shorter, short straights, pacing, 7 themes) from 2026-12-18, before anyone raced it
const FROZEN = ['50035332', '270c1145', '89325c8a', '978bc188'];
