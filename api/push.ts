/**
 * Vercel function: GET /api/push (the VAPID public key) and POST /api/push
 * (save or drop a browser's subscription to today's daily). See
 * src/shared/pushApi.ts. Off without DATABASE_URL or the VAPID keys.
 */
import { handlePush } from '../src/shared/pushApi.js';
import { clientIp, hashIp } from '../src/shared/scoresApi.js';
import { neonPushDb, vapidKeys } from './_pushDb.js';

const url = process.env.DATABASE_URL;
const db = url ? neonPushDb(url) : null;
const keys = vapidKeys();

const handle = (req: Request) => handlePush(req, db, keys, () => hashIp(clientIp(req), process.env.SCORES_IP_SALT ?? 'kart-racer-3'));
export const GET = handle;
export const POST = handle;
