import type { KartInput } from './kartPhysics.js';
import type { Racer, RaceSim } from './raceSim.js';

/**
 * A scripted Rampage driver: lines up with the nearest CPU kart ahead and
 * fires a stored boost into it once it's close. Drives `?bot` in Rampage,
 * and tests and scripts/rampage-lab.ts use it to tune the takedown speeds.
 */
export function huntInput(sim: RaceSim, r: Racer): KartInput {
  let target: Racer | null = null;
  let best = Infinity;
  for (const o of sim.racers) {
    if (o === r || !o.spec.ai || o.wreck > 0) continue;
    const ahead = sim.path.wrap(o.proj.s - r.proj.s);
    if (ahead < 1 || ahead > 90) continue;
    if (ahead < best) {
      best = ahead;
      target = o;
    }
  }
  if (!target) return sim.driveLike(r, { itemSkill: 1 });
  const lined = Math.abs(target.proj.lateral - r.proj.lateral) < 2.5;
  const item = best < 30 && lined && r.items > 0 && !r.itemHeld && r.kart.boostTime <= 0.1;
  const toWall = target.proj.lateral >= 0 ? 1 : -1;
  // far off: chase along their side of the road; close: aim a little to their inside, so the shove sends them toward the wall
  const aim = best > 14 ? target.proj.lateral + (target.proj.lateral - r.proj.lateral) * 0.3 : target.proj.lateral - toWall * 0.8;
  const input = sim.driveLike(r, { itemSkill: 0, lateralBias: aim, cornerCut: best > 14 ? 0.2 : 0, pace: 1, laneLift: false });
  return { ...input, item: item || (r.items >= 3 && !r.itemHeld && best > 60) };
}
