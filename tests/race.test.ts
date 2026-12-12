import { describe, expect, it } from 'vitest';
import { Race } from '../src/sim/race';
import { crossedForward } from '../src/track/trackPath';

const L = 1000;
const make = () => new Race({ laps: 2, trackLength: L, startS: 0, checkpointCount: 4, countdownSeconds: 3 });

/** Drive from s=990 forward `distance` metres in 5 m steps. */
function drive(race: Race, from: number, distance: number) {
  const events = [];
  let s = from;
  for (let d = 0; d < distance; d += 5) {
    const next = (s + 5) % L;
    events.push(...race.update(0.1, s, next));
    s = next;
  }
  return { events, s };
}

describe('crossedForward', () => {
  it('detects forward crossings, including across the wrap', () => {
    expect(crossedForward(95, 105, 100, L)).toBe(true);
    expect(crossedForward(995, 5, 0, L)).toBe(true);
    expect(crossedForward(105, 95, 100, L)).toBe(false);
    expect(crossedForward(10, 20, 100, L)).toBe(false);
    expect(crossedForward(0, 500, 100, L)).toBe(false); // teleport
  });
});

describe('race', () => {
  it('counts down then starts', () => {
    const race = make();
    const events = [];
    for (let i = 0; i < 31; i++) events.push(...race.update(0.1, 990, 990));
    expect(events.filter((e) => e.type === 'countdown').map((e) => (e as { value: number }).value)).toEqual([3, 2, 1]);
    expect(events.at(-1)).toEqual({ type: 'go' });
    expect(race.phase).toBe('racing');
  });

  it('counts laps and finishes', () => {
    const race = make();
    for (let i = 0; i < 31; i++) race.update(0.1, 990, 990);
    const { events } = drive(race, 990, 2 * L + 20);
    const laps = events.filter((e) => e.type === 'lap');
    expect(laps).toHaveLength(2);
    expect(race.phase).toBe('finished');
    const finish = events.find((e) => e.type === 'finish');
    expect(finish && finish.type === 'finish' && finish.totalMs).toBeGreaterThan(30_000);
  });

  it('does not count a lap when checkpoints are skipped', () => {
    const race = make();
    for (let i = 0; i < 31; i++) race.update(0.1, 990, 990);
    // cross the line, then "teleport" to just before the line again
    drive(race, 990, 30);
    const { events } = drive(race, 990, 30);
    expect(events.some((e) => e.type === 'lap')).toBe(false);
    expect(race.lap).toBe(1);
  });
});
