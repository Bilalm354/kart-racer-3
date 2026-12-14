/**
 * Vercel function: GET /api/challenges?c=CODE&d=DEVICE and POST /api/challenges
 * (create). Logic in src/shared/challengesApi.ts; see docs/multiplayer-plan.md.
 */
import { handleChallenges } from '../../src/shared/challengesApi.js';
import { neonChallengeDb } from '../_challengesDb.js';

const url = process.env.DATABASE_URL;
const db = url ? neonChallengeDb(url) : null;

const handle = (req: Request) => handleChallenges(req, db, { salt: process.env.SCORES_IP_SALT ?? 'kart-racer-3' });
export const GET = handle;
export const POST = handle;
