/**
 * Tuning aid for Rampage: 90 s runs with the scripted hunter (sim/rampageHunter.ts)
 * on the Scrapyard and on Meadow Loop, and a do-nothing autopilot, printing
 * takedowns, how they happened, best chain and wall hits by the CPU karts.
 * Usage: npx tsx scripts/rampage-lab.ts
 */
import { RaceSim, RACE_CHECKPOINTS, type SimEvent } from '../src/sim/raceSim';
import { rampageRivals } from '../src/sim/rampage';
import { huntInput } from '../src/sim/rampageHunter';
import { RAMPAGE_LAPS } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { SCRAPYARD } from '../src/track/scrapyard';
import { TrackPath } from '../src/track/trackPath';
import { TRACKS, type TrackDef } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';

function run(def: TrackDef, driver: 'hunt' | 'cruise', wait = 0) {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'you', color: 0, ai: null }, ...rampageRivals([1, 2, 3])], {
    laps: RAMPAGE_LAPS, checkpoints: RACE_CHECKPOINTS, countdown: 3, rampage: true,
  });
  const you = sim.racers[0]!;
  const kinds = { wall: 0, spin: 0 };
  let cpuWallHits = 0;
  let cpuStuck = 0;
  let myWallHits = 0;
  // is there always someone to hit? time with nobody driving within 60 m ahead, and the longest wait
  let empty = 0;
  let spell = 0;
  let longest = 0;
  let steps = 0;
  let near = 0;
  for (let i = 0; i < 60 * 100 && !sim.rampage!.ended; i++) {
    // `wait`: hold still this many steps after GO, so each run meets the CPU karts somewhere else
    const input = sim.rampage!.steps < wait ? { throttle: 0, brake: 0, steer: 0, drift: false } : driver === 'hunt' ? huntInput(sim, you) : { ...sim.driveLike(you, { itemSkill: 0 }), item: false };
    const ev: SimEvent[] = sim.step(1 / 60, input);
    if (sim.rampage!.steps > 0) {
      steps++;
      const ahead = sim.racers.filter((r) => r.spec.ai && r.wreck === 0).map((r) => path.wrap(r.proj.s - you.proj.s));
      near += ahead.filter((d) => d < 100).length;
      spell = ahead.some((d) => d < 60) ? 0 : spell + 1;
      if (spell) empty++;
      longest = Math.max(longest, spell);
    }
    for (const e of ev) {
      if (e.kind === 'takedown') kinds[e.how]++;
      if (e.kind === 'bump' && !e.withKart && e.racer !== 0) cpuWallHits++;
      if (e.kind === 'unstick' && e.racer !== 0) cpuStuck++;
      if (e.kind === 'bump' && !e.withKart && e.racer === 0) myWallHits++;
    }
  }
  const st = sim.rampage!;
  const alone = { emptyPct: +((100 * empty) / steps).toFixed(1), longestEmptyS: +(longest / 60).toFixed(2), within100m: +(near / steps).toFixed(1) };
  return { score: st.score, takedowns: st.takedowns, ...kinds, bestChain: st.bestChain, cpuWallHits, cpuStuck, myWallHits, ...alone };
}

// one track with an argument (scrapyard / meadow-loop), so the two can run side by side
for (const def of [SCRAPYARD, TRACKS[0]!].filter((d) => !process.argv[2] || d.id === process.argv[2])) {
  const runs = [0, 20, 40, 60, 80, 100].map((w) => run(def, 'hunt', w));
  const avg = (k: 'score' | 'takedowns' | 'wall' | 'spin' | 'myWallHits') => (runs.reduce((a, r) => a + r[k], 0) / runs.length).toFixed(1);
  console.log(def.name, 'hunt x6: score', avg('score'), 'takedowns', avg('takedowns'), 'wall', avg('wall'), 'spin', avg('spin'), 'my wall hits', avg('myWallHits'), 'scores', runs.map((r) => r.score).join(' '));
  console.log(def.name, 'empty road ahead:', runs.map((r) => `${r.emptyPct}% (longest ${r.longestEmptyS} s, ${r.within100m} karts within 100 m)`).join(', '));
  console.log(def.name, 'cruise', run(def, 'cruise'));
}
