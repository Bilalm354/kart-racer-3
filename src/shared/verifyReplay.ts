/**
 * Server-side proof of a time trial: re-run the submitted inputs through the
 * same deterministic simulation the game uses, and accept the lap times only
 * if they come out identical. A hand-edited time, or inputs that don't
 * actually finish the race, are rejected.
 *
 * Runs in the /api/scores function (Node), so everything it imports must be
 * pure (no three.js, no DOM) with .js relative imports; tsc -p api checks.
 */
import { RACE_COUNTDOWN_S, REPLAY_HZ, replayProblem, runReplay, type Replay } from '../sim/replay.js';
import { TRACKS } from '../track/tracks.js';
import { MAX_TOTAL_MS } from './scoreRules.js';

export type ReplayVerdict = { ok: true; lapTimes: number[]; totalMs: number } | { ok: false; error: string };

export type VerifyReplay = (trackId: string, lapTimes: number[], replay: unknown) => ReplayVerdict;

export const verifyReplay: VerifyReplay = (trackId, lapTimes, replay) => {
  const def = TRACKS.find((t) => t.id === trackId);
  if (!def) return { ok: false, error: 'Unknown track' };
  const stepsFor = (ms: number) => RACE_COUNTDOWN_S * REPLAY_HZ + Math.ceil((ms * REPLAY_HZ) / 1000) + REPLAY_HZ;
  const problem = replayProblem(replay, trackId, stepsFor(MAX_TOTAL_MS));
  if (problem) return { ok: false, error: problem };
  // The race ends on the step that crosses the line, so stop a second after
  // the claimed finish: that bounds the CPU any one submission can cost.
  const claimed = lapTimes.reduce((a, b) => a + b, 0);
  const r = replay as Replay;
  const result = runReplay(def, r, RACE_COUNTDOWN_S, stepsFor(claimed));
  if (!result.finished) {
    const inputSteps = r.runs.reduce((sum, v, i) => (i % 3 === 0 ? sum + v : sum), 0);
    return { ok: false, error: result.steps < inputSteps ? 'Replay does not reproduce these lap times' : 'Replay does not finish the race' };
  }
  const same = result.lapTimes.length === lapTimes.length && result.lapTimes.every((t, i) => t === lapTimes[i]);
  if (!same) return { ok: false, error: 'Replay does not reproduce these lap times' };
  return { ok: true, lapTimes: result.lapTimes, totalMs: result.totalMs };
};
