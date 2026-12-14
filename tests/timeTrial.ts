import { RaceSim, RACE_CHECKPOINTS } from '../src/sim/raceSim';
import { quantizeInput, RACE_COUNTDOWN_S, ReplayRecorder, type Replay } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import type { TrackDef } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';
import { TRACK_RULES } from '../src/shared/trackRules';

/**
 * Drive a time trial the way game.ts records one, with a bot that grabs boost
 * boxes and fires them, so items go through the replay too.
 */
export function recordTimeTrial(def: TrackDef, laps = def.laps, itemSkill = 1): { replay: Replay; lapTimes: number[] } {
  const path = new TrackPath(def);
  const sim = new RaceSim(path, computeWalls(path), placePads(path), [{ name: 'me', color: 0, ai: null }], {
    laps,
    checkpoints: RACE_CHECKPOINTS,
    countdown: RACE_COUNTDOWN_S,
  });
  const you = sim.racers[0]!;
  const rec = new ReplayRecorder(def.id, TRACK_RULES[def.id]!.ruleset);
  for (let i = 0; i < 60 * 200 && you.finishTime === null; i++) {
    if (sim.sinceGo >= -0.05 && sim.sinceGo < 0) {
      sim.pressStart(you);
      rec.pressStart();
    }
    const input = sim.sinceGo < 0 ? null : quantizeInput(sim.driveLike(you, { itemSkill }));
    rec.record(input);
    sim.step(1 / 60, input ?? { throttle: 0, brake: 0, steer: 0, drift: false });
  }
  if (you.finishTime === null) throw new Error('autopilot did not finish');
  return { replay: rec.finish(), lapTimes: [...you.race.lapTimes] };
}
