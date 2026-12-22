/**
 * Tuning aid for Rampage: runs on the Scrapyard (or Meadow Loop) with the
 * scripted hunter (sim/rampageHunter.ts), slower-witted versions of it that
 * stand in for people (they react late and rarely boost), and a do-nothing
 * autopilot. Prints score, takedowns, how long runs last and their overtime.
 * Usage: npx tsx scripts/rampage-lab.ts [scrapyard|meadow-loop] [hunt|good|casual|cruise]
 * (one driver per process, side by side, is quickest)
 */
import { RaceSim, RACE_CHECKPOINTS } from '../src/sim/raceSim';
import type { KartInput } from '../src/sim/kartPhysics';
import { RAMPAGE, rampageRivals } from '../src/sim/rampage';
import { huntInput } from '../src/sim/rampageHunter';
import { RAMPAGE_LAPS } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { SCRAPYARD } from '../src/track/scrapyard';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS, type TrackDef } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

/** `every`: steps between looks at the road; `boost`: share of its chances to fire that it takes */
const DRIVERS = {
  hunt: { every: 1, boost: 1 },
  good: { every: 12, boost: 0.6 },
  casual: { every: 24, boost: 0.2 },
  cruise: { every: 1, boost: 0 },
} as const;
type Driver = keyof typeof DRIVERS;
const IDLE: KartInput = { throttle: 0, brake: 0, steer: 0, drift: false };

function run(def: TrackDef, driver: Driver, wait = 0) {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'you', color: 0, ai: null }, ...rampageRivals([1, 2, 3])], {
    laps: RAMPAGE_LAPS, checkpoints: RACE_CHECKPOINTS, countdown: RAMPAGE.countdown, rampage: true,
  });
  const you = sim.racers[0]!;
  const st = sim.rampage!;
  const { every, boost } = DRIVERS[driver];
  let input = IDLE;
  let looks = 0;
  let walls = 0;
  let frenzyAt = 0;
  let overtimeAt = 0;
  // is there always someone to hit? the longest time with nobody driving within 60 m ahead
  let spell = 0;
  let longest = 0;
  while (!st.ended) {
    // `wait`: hold still this many steps after GO, so each run meets the CPU karts somewhere else
    if (st.steps < wait) input = IDLE;
    else if (driver === 'cruise') input = { ...sim.driveLike(you, { itemSkill: 0 }), item: false };
    else if (every === 1) input = huntInput(sim, you);
    else if (st.steps % every === 0) {
      input = huntInput(sim, you);
      if (input.item) input = { ...input, item: (++looks * 0.618) % 1 < boost };
    } else input = { ...input, item: false };
    for (const e of sim.step(1 / 60, input)) {
      if (e.kind === 'takedown' && e.how === 'wall') walls++;
      if (e.kind === 'frenzy') frenzyAt = st.steps / 60;
      if (e.kind === 'overtime') overtimeAt = st.steps / 60;
    }
    if (st.steps > 0) {
      const ahead = sim.racers.some((r) => r.spec.ai && r.wreck === 0 && path.wrap(r.proj.s - you.proj.s) < 60);
      spell = ahead ? 0 : spell + 1;
      longest = Math.max(longest, spell);
    }
  }
  const s = st.steps / 60;
  return { score: st.score, takedowns: st.takedowns, walls, seconds: +s.toFixed(1), frenzyAt: +frenzyAt.toFixed(1), overtime: overtimeAt ? +(s - overtimeAt).toFixed(1) : 0, longestEmpty: +(longest / 60).toFixed(2) };
}

const [track = 'scrapyard', only] = process.argv.slice(2);
const def = [SCRAPYARD, ...TRACKS].find((t) => t.id === track)!;
for (const d of (Object.keys(DRIVERS) as Driver[]).filter((k) => !only || k === only)) {
  console.log(def.name, d);
  console.table([0, 25, 50, 75].map((w) => run(def, d, w)));
}
