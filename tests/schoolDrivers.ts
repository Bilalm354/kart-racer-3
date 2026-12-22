import { demoInput } from '../src/school/demo';
import type { DrillRun } from '../src/school/drills';
import { seededRandom } from '../src/sim/items';
import type { KartInput } from '../src/sim/kartPhysics';
import type { RaceSim } from '../src/sim/raceSim';

/**
 * Stand-ins for people in the driving school: the example driver through
 * human hands. Every input arrives late, by a different amount each run and
 * for each control, and a learner steers all or nothing and now and then
 * fumbles DRIFT.
 */
export function schoolDriver(kind: 'quick' | 'learner', seed: number) {
  const rand = seededRandom(seed * 7919 + 13);
  const late = kind === 'quick' ? [1, 5] : [6, 14];
  const lag = () => Math.round(late[0]! + rand() * (late[1]! - late[0]!));
  const lags = { steer: lag(), drift: lag(), item: lag() };
  const tapGap = kind === 'quick' ? 7 + Math.round(rand() * 4) : 10 + Math.round(rand() * 8);
  // boosts are tapped off by feel, not one by one: how many are left to tap, and when the next is due
  let taps = 0;
  let due = 0;
  const past: KartInput[] = [];
  const pressAt: number[] = [];
  const spread = kind === 'quick' ? 0.12 : 0.6;
  return {
    drive: (sim: RaceSim, run: DrillRun): KartInput => {
      past.push(demoInput(sim, run));
      const was = (n: number) => past[Math.max(0, past.length - 1 - n)]!;
      const now = was(0);
      let steer = was(lags.steer).steer;
      if (kind === 'learner') steer = Math.abs(steer) > 0.35 ? Math.sign(steer) : 0;
      if (taps === 0 && was(lags.item).item) {
        taps = sim.player!.items;
        due = 0;
      }
      const item = taps > 0 && due <= 0;
      if (item) {
        taps--;
        due = tapGap;
      }
      due--;
      return { ...now, steer, drift: was(lags.drift).drift, item };
    },
    press: (sim: RaceSim, run: DrillRun) => {
      pressAt[run.round] ??= (rand() - 0.5) * spread;
      if (!sim.player!.start.pressed && (run.drill.rounds || (run.drill.measure === 'time' && kind === 'quick')) && sim.sinceGo >= pressAt[run.round]!) sim.pressStart(sim.player!);
    },
  };
}
