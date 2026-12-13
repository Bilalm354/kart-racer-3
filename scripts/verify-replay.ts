/**
 * Verify a score submission the way /api/scores does, from the command line.
 *   npx tsx scripts/verify-replay.ts submission.json
 *   echo '{"trackId":..., "lapTimes":[...], "replay":{...}}' | npx tsx scripts/verify-replay.ts
 * Prints the verdict as JSON; exits 1 if the replay is rejected.
 * The e2e test uses it as a stand-in server for a time trial recorded in a real browser.
 */
import { readFileSync } from 'node:fs';
import { verifyReplay } from '../src/shared/verifyReplay';

const file = process.argv[2];
const body = JSON.parse(readFileSync(file ?? 0, 'utf8')) as { trackId: string; lapTimes: number[]; replay: unknown };
const t0 = performance.now();
const verdict = verifyReplay(body.trackId, body.lapTimes, body.replay);
console.log(JSON.stringify({ ...verdict, ms: Math.round(performance.now() - t0) }));
process.exit(verdict.ok ? 0 : 1);
