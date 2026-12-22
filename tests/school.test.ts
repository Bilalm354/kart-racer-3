import { describe, expect, it } from 'vitest';
import { coachText, startSummary, startText } from '../src/school/coach';
import { demoInput, runDrill } from '../src/school/demo';
import { better, DRILLS, drillById, MAX_STARS, nextStarText, starsFor } from '../src/school/drills';
import { quantizeInput } from '../src/sim/replay';
import { SCHOOL } from '../src/track/school';
import { TrackPath } from '../src/track/trackPath';
import { computeWalls } from '../src/track/walls';
import { schoolDriver } from './schoolDrivers';

const path = new TrackPath(SCHOOL);
const walls = computeWalls(path);
const go = (id: string, who?: ReturnType<typeof schoolDriver>) => runDrill(path, walls, drillById(id), who?.drive, who?.press).outcome;
const stars = (id: string, who?: ReturnType<typeof schoolDriver>) => {
  const o = go(id, who);
  return o.passed ? starsFor(drillById(id), o.score) : 0;
};

describe('driving school track', () => {
  it('closes, keeps its corners drivable and no barrier on the road', () => {
    const tightest = Math.min(...path.samples.map((s) => 1 / Math.max(1e-6, Math.abs(s.curvature))));
    expect(tightest).toBeGreaterThan(SCHOOL.width / 2 + SCHOOL.verge);
    for (const w of walls) expect(Math.abs(path.project(w.x, w.z).lateral)).toBeGreaterThan(SCHOOL.width / 2);
  });
});

describe('drills', () => {
  it('has nine, with limits that get harder', () => {
    expect(DRILLS).toHaveLength(9);
    expect(MAX_STARS).toBe(27);
    for (const d of DRILLS) {
      expect(better(d, d.limits[1], d.limits[0]), d.id).toBe(true);
      expect(better(d, d.limits[2], d.limits[1]), d.id).toBe(true);
    }
  });

  it.each(DRILLS.map((d) => d.id))('%s: the example earns three stars, a learner gets one in a few tries but not three every time', (id) => {
    expect(stars(id)).toBe(3);
    const learner = [1, 2, 3, 4, 5, 6].map((seed) => stars(id, schoolDriver('learner', seed)));
    expect(Math.max(...learner)).toBeGreaterThanOrEqual(1);
    expect(learner.filter((n) => n === 3).length).toBeLessThan(3);
    // and doing nothing but steering earns nothing where the drill is a drift
    if (['first-drift', 'big-charge', 'flick', 's-bends'].includes(id)) {
      const o = runDrill(path, walls, drillById(id), (sim, run) => ({ ...demoInput(sim, run), drift: false }), () => {}).outcome;
      expect(o.passed).toBe(false);
    }
  });

  it('gives everyone the rocket start in a timed drill, and nobody in Rocket start', () => {
    const grade = (id: string) => {
      let g = '';
      runDrill(path, walls, drillById(id), demoInput, () => {}, (_s, _r, events) => {
        for (const e of events) if (e.kind === 'start') g ||= e.e.grade;
      });
      return g;
    };
    for (const d of DRILLS.filter((x) => x.measure === 'time')) expect(grade(d.id), d.id).toBe('perfect');
    expect(grade('rocket')).toBe('none');
  });

  it('counts stars from the score, both ways round', () => {
    const time = drillById('hairpin');
    expect(starsFor(time, null)).toBe(0);
    expect(starsFor(time, time.limits[2])).toBe(3);
    expect(starsFor(time, time.limits[2] + 0.01)).toBe(2);
    expect(nextStarText(time, time.limits[2] + 0.4)).toBe('0.40 s to three stars');
    const speed = drillById('big-charge');
    expect(starsFor(speed, speed.limits[0] - 1)).toBe(0);
    expect(starsFor(speed, speed.limits[2] + 5)).toBe(3);
    expect(nextStarText(speed, speed.limits[2])).toBe('');
  });
});

describe('S-bends', () => {
  const d = drillById('s-bends');

  it('drifting pays: the quickest line without a drift is well behind the example', () => {
    const example = go('s-bends') as { passed: true; score: number };
    let quickest = Infinity;
    for (const pace of [1.05, 1.15, 1.28, 1.4]) {
      for (const cornerCut of [0.75, 0.9, 1]) {
        let t = 0;
        const { ghost } = runDrill(path, walls, d, (sim) => {
          t = sim.player!.race.raceTime;
          return quantizeInput({ ...sim.driveLike(sim.player!, { drift: false, pace, cornerCut, itemSkill: 0 }), item: false });
        });
        expect(ghost).toBeTruthy();
        quickest = Math.min(quickest, t);
      }
    }
    expect(quickest).toBeGreaterThan(example.score * 1.08);
    // and never three stars, even if it counted
    expect(quickest).toBeGreaterThan(d.limits[2]);
  });

  it('counts a quick, tidy drift in every bend, but not a tap', () => {
    // hold DRIFT only until each drift is `keep` steps old
    const shortDrifts = (keep: number) => {
      let age = 0;
      let bend = 0;
      let count = 0;
      const { outcome } = runDrill(path, walls, d, (sim, run) => {
        const i = demoInput(sim, run);
        const dir = sim.player!.kart.driftDir;
        age = dir ? age + 1 : 0;
        if (age > keep) bend = dir;
        // once this bend's drift is let go, no more until the next bend goes the other way
        if (dir === 0 && i.drift && bend && Math.sign(i.steer) !== bend) bend = 0;
        return bend ? { ...i, drift: false } : i;
      }, undefined, (_sim, run) => (count = run.drifts));
      return { outcome, count };
    };
    expect(shortDrifts(12).count).toBe(4);
    expect(shortDrifts(3).count).toBe(0);
  });
});

describe('coach', () => {
  it('Rocket start: says how each press was and which way to adjust', () => {
    expect(startSummary([-0.12, -0.04, 0.02])).toEqual(['Start 1: 0.12 s early', 'Start 2: 0.04 s early', 'Start 3: 0.02 s late', 'Press a touch later.']);
    expect(startSummary([0.08, null, 0]).slice(1)).toEqual(['Start 2: Too late', 'Start 3: Right on GO!', 'Press a touch earlier.']);
    expect(startSummary([0.05, -0.05, 0])).toHaveLength(3);
    expect(startSummary([])).toEqual([]);
  });


  it('calls the next bend as soon as the last drift is let go', () => {
    // the example driver, a beat slow to press again
    let off = 0;
    const said: string[] = [];
    runDrill(path, walls, drillById('s-bends'), (sim, run) => {
      const i = demoInput(sim, run);
      off = i.drift ? off + 1 : 0;
      return { ...i, drift: i.drift && off > 8 };
    }, undefined, (sim, run) => {
      const c = run.cue(sim);
      if (c?.startsWith('drift') && said.at(-1) !== c) said.push(c);
    });
    expect(said).toEqual(['drift-left', 'drift-right', 'drift-left', 'drift-right']);
  });


  it('names the control in front of you', () => {
    expect(coachText('drift-left', 'hairpin', true)).toBe('Hold DRIFT + steer left');
    expect(coachText('drift-left', 'hairpin', false)).toBe('Hold Space + ←');
    expect(coachText('hold', 'big-charge', true)).toBe('Hold till purple');
    expect(coachText(null, 'final', true)).toBeNull();
    expect(startText(-0.12)).toBe('0.12 s early');
    expect(startText(0.05)).toBe('0.05 s late');
    expect(startText(null)).toBe('Too late');
  });
});
