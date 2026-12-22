import { describe, expect, it } from 'vitest';
import type { Difficulty } from '../src/sim/rivals';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { labRace, type LabDriver } from './labDrivers';

const SEEDS = [1, 2, 3, 4];

/** Lab drivers (tests/labDrivers.ts) against every level; `scripts/race-lab.ts` prints the same with more races. */
describe.each(TRACKS)('who wins on $name', (def) => {
  const path = new TrackPath(def);
  // only as far as you crossing the line: your place is settled then
  const places = (level: Difficulty, kind: LabDriver) => SEEDS.map((n) => labRace(def, level, kind, n, { path, untilYou: true }).you.place);

  it('Easy: a cautious driver who never drifts always wins, a sloppy first-timer usually does, and it stays close', () => {
    expect(places('easy', 'novice')).toEqual(SEEDS.map(() => 1));
    const races = SEEDS.map((n) => labRace(def, 'easy', 'casual', n, { path }));
    expect(races.filter((r) => r.you.place === 1).length).toBeGreaterThanOrEqual(2);
    for (const { sim, you } of races) {
      const best = Math.min(...sim.racers.slice(1).map((r) => r.finishTime!));
      expect(Math.abs(you.finishTime! - best)).toBeLessThan(8);
    }
  });

  it('Medium is won by clean drifts, not without them', () => {
    expect(places('medium', 'expert').filter((p) => p === 1).length).toBeGreaterThanOrEqual(3);
    expect(places('medium', 'novice')).not.toContain(1);
  });

  it('Hard beats a driver who never drifts', () => {
    expect(places('hard', 'griper')).not.toContain(1);
  });

  it('Expert beats a clean but careful driver, and is within reach of a very quick one', () => {
    expect(places('expert', 'expert')).not.toContain(1);
    for (const n of SEEDS) {
      const { sim, you } = labRace(def, 'expert', 'owner', n, { path });
      expect(you.finishTime!).toBeLessThan(sim.standings()[0]!.finishTime! * 1.12);
    }
  });
});
