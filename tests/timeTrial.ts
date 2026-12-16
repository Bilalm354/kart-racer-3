import { RaceSim, RACE_CHECKPOINTS, type RacerSpec } from '../src/sim/raceSim';
import { rivalSpecs, type Difficulty } from '../src/sim/rivals';
import { quantizeInput, RACE_COUNTDOWN_S, ReplayRecorder, type Replay } from '../src/sim/replay';
import { placePads } from '../src/track/pads';
import { TrackPath } from '../src/track/trackPath';
import type { TrackDef } from '../src/track/tracks';
import { computeWalls } from '../src/track/walls';
import { rulesWith } from '../src/shared/dailyRules';

/**
 * Drive a time trial the way game.ts records one, with a bot that grabs boost
 * boxes and fires them, so items go through the replay too.
 */
export function recordTimeTrial(
  def: TrackDef,
  laps = def.laps,
  itemSkill = 1,
  /** race the bots at this difficulty, as game.ts's 'race' mode does */
  rivals?: Difficulty,
): { replay: Replay; lapTimes: number[] } {
  const path = new TrackPath(def);
  const specs: RacerSpec[] = [{ name: 'me', color: 0, ai: null }];
  if (rivals) specs.push(...rivalSpecs(rivals, [1, 2, 3]));
  const sim = new RaceSim(path, computeWalls(path), placePads(path), specs, {
    laps,
    checkpoints: RACE_CHECKPOINTS,
    countdown: RACE_COUNTDOWN_S,
    rubberBand: rivals === 'easy',
    easy: rivals === 'easy',
  });
  const you = sim.racers[0]!;
  const rec = new ReplayRecorder(def.id, rulesWith(def.id)[def.id]!.ruleset);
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
