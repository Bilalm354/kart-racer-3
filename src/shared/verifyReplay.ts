/**
 * Server-side proof of a time trial: re-run the submitted inputs through the
 * same deterministic simulation the game uses, and accept the lap times only
 * if they come out identical. A hand-edited time, or inputs that don't
 * actually finish the race, are rejected.
 *
 * Runs in the /api/scores function (Node), so everything it imports must be
 * pure (no three.js, no DOM) with .js relative imports; tsc -p api checks.
 */
import type { GhostLap } from '../sim/ghost.js';
import { RACE_COUNTDOWN_S, REPLAY_HZ, replayProblem, runReplay, type Replay, type RunReplayOptions } from '../sim/replay.js';
import { dailyDef } from '../track/daily.js';
import { TRACKS } from '../track/tracks.js';
import { SCRAPYARD } from '../track/scrapyard.js';
import { RAMPAGE } from '../sim/rampage.js';
import { MAX_TOTAL_MS, rampageTrack } from './scoreRules.js';

export type ReplayVerdict =
  | { ok: true; lapTimes: number[]; totalMs: number; ghost?: GhostLap }
  | { ok: false; error: string };

/**
 * `opts.laps`: how many laps the race had (default: the track's; a challenge
 * attempt is 3 too). `opts.ghost`: also return the whole run as a ghost, recorded
 * by the server itself so it can't be faked.
 */
export type VerifyReplay = (trackId: string, lapTimes: number[], replay: unknown, opts?: RunReplayOptions) => ReplayVerdict;

export const verifyReplay: VerifyReplay = (trackId, lapTimes, replay, opts = {}) => {
  // a daily is rebuilt from its date
  const def = TRACKS.find((t) => t.id === trackId) ?? dailyDef(trackId);
  if (!def) return { ok: false, error: 'Unknown track' };
  const stepsFor = (ms: number) => RACE_COUNTDOWN_S * REPLAY_HZ + Math.ceil((ms * REPLAY_HZ) / 1000) + REPLAY_HZ;
  const problem = replayProblem(replay, trackId, stepsFor(MAX_TOTAL_MS));
  if (problem) return { ok: false, error: problem };
  // The race ends on the step that crosses the line, so stop a second after
  // the claimed finish: that bounds the CPU any one submission can cost.
  const claimed = lapTimes.reduce((a, b) => a + b, 0);
  const r = replay as Replay;
  const result = runReplay(def, r, RACE_COUNTDOWN_S, stepsFor(claimed), opts);
  if (!result.finished) {
    const inputSteps = r.runs.reduce((sum, v, i) => (i % 3 === 0 ? sum + v : sum), 0);
    return { ok: false, error: result.steps < inputSteps ? 'Replay does not reproduce these lap times' : 'Replay does not finish the race' };
  }
  const same = result.lapTimes.length === lapTimes.length && result.lapTimes.every((t, i) => t === lapTimes[i]);
  if (!same) return { ok: false, error: 'Replay does not reproduce these lap times' };
  const verdict: ReplayVerdict = { ok: true, lapTimes: result.lapTimes, totalMs: result.totalMs };
  if (opts.ghost && result.ghost) verdict.ghost = result.ghost;
  return verdict;
};

/** A Rampage post is real only if its replay, re-run with every CPU kart, scores exactly this. */
export type VerifyRampage = (boardId: string, score: number, replay: unknown) => { ok: true } | { ok: false; error: string };

export const verifyRampage: VerifyRampage = (boardId, score, replay) => {
  const track = rampageTrack(boardId);
  const def = track === SCRAPYARD.id ? SCRAPYARD : undefined;
  if (!def) return { ok: false, error: 'Unknown track' };
  // the countdown, the run and a second to spare: bounds the CPU one post can cost
  const steps = (RAMPAGE.countdown + RAMPAGE.maxSeconds + 1) * REPLAY_HZ;
  const problem = replayProblem(replay, def.id, steps);
  if (problem) return { ok: false, error: problem };
  const result = runReplay(def, replay as Replay, RAMPAGE.countdown, steps, { rampage: true });
  if (!result.finished) return { ok: false, error: 'Replay does not finish the run' };
  if (result.score !== score) return { ok: false, error: 'Replay does not reproduce this score' };
  return { ok: true };
};
