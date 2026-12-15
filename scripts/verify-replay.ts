/**
 * Verify a score submission the way /api/scores does, from the command line.
 *   npx tsx scripts/verify-replay.ts submission.json
 *   echo '{"trackId":..., "lapTimes":[...], "replay":{...}}' | npx tsx scripts/verify-replay.ts
 * Prints the verdict as JSON; exits 1 if the replay is rejected.
 * The e2e test uses it as a stand-in server for runs recorded in a real browser (any mode).
 */
import { readFileSync } from 'node:fs';
import { verifyOptionsFor } from '../src/shared/scoresApi';
import type { ScoreSubmission } from '../src/shared/scoreRules';
import { verifyReplay } from '../src/shared/verifyReplay';

const file = process.argv[2];
const body = JSON.parse(readFileSync(file ?? 0, 'utf8')) as ScoreSubmission;
const t0 = performance.now();
// a bot race re-runs the bots, an online race starts from its grid seat
const verdict = verifyReplay(body.trackId, body.lapTimes, body.replay, verifyOptionsFor({ ...body, mode: body.mode ?? 'tt' }));
console.log(JSON.stringify({ ...verdict, ms: Math.round(performance.now() - t0) }));
process.exit(verdict.ok ? 0 : 1);
