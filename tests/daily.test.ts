import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/sim/autopilot';
import { hashString } from '../src/sim/items';
import { RACE_CHECKPOINTS, RaceSim } from '../src/sim/raceSim';
import {
  DAILY_LAUNCH, dailyArchive, dailyDate, dailyDef, dailyId, dailyLabel, dailyProblem, dailyTrack, fromSaved, generateDaily, isOpenDaily, pacingProblem, roomAfter, savedOf, TIGHTEST, todayUtc,
} from '../src/track/daily';
import { SAVED_DAILIES } from '../src/track/dailySaved';
import { layoutPoints, TrackPath } from '../src/track/trackPath';
import type { TrackDef } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const day = (n: number) => new Date(Date.parse(`${DAILY_LAUNCH}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('daily track generator', () => {
  it('saved days rebuild exactly as they were raced (changing them would move their boards)', () => {
    const shape = (d: string) => (hashString(JSON.stringify(dailyTrack(d).def)) >>> 0).toString(16);
    expect([shape(day(0)), shape(day(1))]).toEqual(FROZEN);
  });

  it('saved days run from launch with no gaps, and keep every rule', () => {
    const dates = Object.keys(SAVED_DAILIES).sort();
    expect(dates.length).toBeGreaterThanOrEqual(2);
    dates.forEach((date, n) => {
      expect(date).toBe(day(n));
      const t = dailyTrack(date);
      const def = t.def;
      const path = new TrackPath(def);
      expect(def.id).toBe(dailyId(date));
      expect(def.laps).toBe(1);
      expect(layoutPoints(def.layout!).gap, date).toBeLessThan(1);
      expect(dailyProblem(def, path), date).toBeNull();
      expect(t.corners.length, date).toBeGreaterThanOrEqual(5);
      const at = t.corners.map((c) => c.at);
      expect([...at].sort((a, b) => a - b), date).toEqual(at);
    });
  });

  it('saved data rebuilds a generated day exactly', () => {
    for (const date of [day(2), day(40), day(200)]) {
      const t = generateDaily(date);
      expect(JSON.stringify(fromSaved(date, savedOf(t)).def)).toBe(JSON.stringify(t.def));
    }
  });

  it('the generator keeps every rule for a year of dates, quickly: short, no long straights, no tight bends, room after every corner', () => {
    let slowest = 0;
    const themes = new Set<string>();
    for (let n = 2; n < 367; n++) {
      const date = day(n);
      const t0 = performance.now();
      const t = generateDaily(date);
      slowest = Math.max(slowest, performance.now() - t0);
      const def = t.def;
      const path = new TrackPath(def);
      expect(def.id).toBe(dailyId(date));
      expect(def.laps).toBe(1);
      expect(layoutPoints(def.layout!).gap, date).toBeLessThan(1);
      expect(dailyProblem(def, path), date).toBeNull();
      expect(pacingProblem(def.layout!), date).toBeNull();
      // no turn too tight for a first-timer, and every corner opens onto road for its boost
      def.layout!.forEach((p, i, all) => {
        if ('straight' in p) return;
        expect(p.r, date).toBeGreaterThanOrEqual(TIGHTEST);
        const next = all[(i + 1) % all.length]!;
        if ('turn' in next) expect(next.turn * p.turn, date).toBeGreaterThan(0);
        else expect(next.straight, date).toBeGreaterThanOrEqual(roomAfter(p) - 1e-6);
      });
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

  it('pacing: nothing tighter than 30 m, and room for the boost after every corner', () => {
    // 17 Dec 2026 (the old generator): 17.5 m hairpins
    expect(pacingProblem(dailyTrack('2026-12-17').def.layout!)).toBe('too tight');
    const ok = [{ straight: 60 }, { turn: 180, r: 30 }, { straight: 44 }, { turn: -75, r: 35 }, { straight: 36 }, { turn: 75, r: 35 }, { straight: 36 }, { turn: 180, r: 45 }];
    expect(pacingProblem(ok)).toBeNull();
    const swap = (i: number, piece: (typeof ok)[number]) => ok.map((p, k) => (k === i ? piece : p));
    // a hairpin needs more than a corner, a corner more than nothing
    expect(pacingProblem(swap(2, { straight: 36 }))).toBe('no room for the boost');
    expect(pacingProblem(swap(4, { straight: 8 }))).toBe('no room for the boost');
    // straight from one bend into one the other way
    expect(pacingProblem([{ straight: 60 }, { turn: 60, r: 55 }, { turn: -60, r: 55 }])).toBe('no room for the boost');
    // the same way is one corner
    expect(pacingProblem([{ straight: 60 }, { turn: 60, r: 55 }, { turn: 60, r: 75 }])).toBeNull();
  });

  it('the tightest daily bend: a player who never drifts or brakes gets round without a barrier, and drifting is quicker', () => {
    const def: TrackDef = {
      ...dailyTrack(day(0)).def,
      boostPads: [],
      layout: [{ straight: 120 }, { turn: 180, r: TIGHTEST }, { straight: 120 }, { turn: 180, r: TIGHTEST }],
    };
    const path = new TrackPath(def);
    const lap = (drift: boolean) => {
      const sim = new RaceSim(path, computeWalls(path), [], [{ name: 'You', color: 0, ai: null }], { laps: 1, checkpoints: RACE_CHECKPOINTS, countdown: 1 });
      const you = sim.racers[0]!;
      let hits = 0;
      for (let i = 0; i < 60 * 60 && you.finishTime === null; i++) {
        const a = autopilot(you.kart, path, you.proj.s, { drift, cornerCut: drift ? 0.9 : 0.4 });
        for (const e of sim.step(1 / 60, drift ? a : { ...a, throttle: 1, brake: 0 })) if (e.kind === 'bump') hits++;
      }
      return { time: you.finishTime ?? Infinity, hits };
    };
    const never = lap(false);
    expect(never.hits).toBe(0);
    expect(lap(true).time).toBeLessThan(never.time * 0.97);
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

// 16 and 17 Dec 2026, built by the old (longer, busier) generator, now saved as data
const FROZEN = ['50035332', '270c1145'];
