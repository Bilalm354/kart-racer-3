/** Vercel function: POST /api/challenges/attempt (verify a 1-lap replay, then store it). */
import { handleChallenges } from '../../src/shared/challengesApi.js';
import { neonChallengeDb } from '../_challengesDb.js';

const url = process.env.DATABASE_URL;
const db = url ? neonChallengeDb(url) : null;

export const POST = (req: Request) => handleChallenges(req, db, { salt: process.env.SCORES_IP_SALT ?? 'kart-racer-3' });
