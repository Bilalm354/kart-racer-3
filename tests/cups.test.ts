import { describe, expect, it } from 'vitest';
import { cpuRace } from '../src/sim/rivals';
import { RACE_CHECKPOINTS, RaceSim } from '../src/sim/raceSim';
import { autopilot } from '../src/sim/autopilot';
import { CUPS, cupById, cupTrack } from '../src/track/cups';
import { autopilotLap, dailyProblem, pacingProblem } from '../src/track/daily';
import { placePads } from '../src/track/pads';
import { layoutPoints, TrackPath } from '../src/track/trackPath';
import { TRACKS } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

const cupOnly = CUPS.slice(1).flatMap((c) => c.tracks);

describe('cups', () => {
  it('four cups of four tracks, the first being the main tracks', () => {
    expect(CUPS.map((c) => c.id)).toEqual(['classic', 'coast', 'ember', 'summit']);
    expect(CUPS.every((c) => c.tracks.length === 4)).toBe(true);
    expect(CUPS[0]!.tracks).toBe(TRACKS);
  });

  it('every track once, with its own id and name', () => {
    const all = CUPS.flatMap((c) => c.tracks);
    expect(new Set(all.map((t) => t.id)).size).toBe(16);
    expect(new Set(all.map((t) => t.name)).size).toBe(16);
  });

  it('each new cup has four different themes', () => {
    for (const c of CUPS.slice(1)) expect(new Set(c.tracks.map((t) => t.theme)).size).toBe(4);
  });

  it('finds cup tracks only, and falls back to the Classic Cup', () => {
    expect(cupTrack('cup-shell-bay')?.name).toBe('Shell Bay');
    expect(cupTrack('meadow-loop')).toBeUndefined();
    expect(cupTrack('daily-2026-12-20')).toBeUndefined();
    expect(cupById('gone').id).toBe('classic');
  });
});

describe.each(cupOnly)('cup track $name', (def) => {
  const path = new TrackPath(def);

  it('closes its loop and keeps the track rules', () => {
    const { gap, headingError } = layoutPoints(def.layout!);
    expect(gap).toBeLessThan(1);
    expect(headingError).toBeLessThan(0.01);
    expect(dailyProblem(def, path)).toBeNull();
    expect(pacingProblem(def.layout!)).toBeNull();
    expect(def.laps).toBe(3);
  });

  it('drifting pays by at least 4%, inside the barriers', () => {
    const grip = autopilotLap(path, false);
    const drift = autopilotLap(path, true);
    expect(drift.ms!).toBeLessThan(grip.ms! * 0.96);
    expect(Math.max(grip.maxLateral, drift.maxLateral)).toBeLessThan(def.width / 2 + def.verge);
  });

  it('a non-drifter who never brakes gets round on Easy, and every kart finishes', () => {
    const { specs, rules } = cpuRace({ name: 'You', color: 0, ai: null }, 'easy');
    const sim = new RaceSim(path, computeWalls(path), placePads(path), specs, { laps: 3, checkpoints: RACE_CHECKPOINTS, countdown: 1, ...rules });
    const you = sim.racers[0]!;
    for (let i = 0; i < 60 * 300 && sim.racers.some((r) => r.finishTime === null); i++) {
      const steer = autopilot(you.kart, path, you.proj.s, { drift: false, cornerCut: 0.5 }).steer;
      sim.step(1 / 60, { throttle: 1, brake: 0, steer, drift: false });
    }
    expect(sim.racers.filter((r) => r.finishTime === null)).toEqual([]);
  });
});
