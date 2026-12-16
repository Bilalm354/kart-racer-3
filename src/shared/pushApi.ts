/**
 * Phone push when someone beats your daily time (docs/daily-main-plan.md,
 * ticket 5). /api/push stores a browser's push subscription for one daily,
 * with the name and time it posted; a score POST that passes it sends a
 * notification (scoresApi.ts calls notifyPassed). Written against PushDb so
 * it's unit tested without a database; api/push.ts plugs in Neon.
 */
import { cleanName } from './scoreRules.js';
import { dailyRule } from './dailyRules.js';
import { dailyDate, dailyId, todayUtc } from '../track/daily.js';
import { pushEndpointOk, sendPush, validTarget, type PushResult, type PushTarget, type VapidKeys } from './webPush.js';

export interface PushSub extends PushTarget {
  trackId: string;
  ruleset: string;
  /** the subscriber's board name */
  name: string;
  /** their best time on that board (the server checks the scores too) */
  totalMs: number;
}

export interface PushDb {
  /** add or update (same endpoint + track): the newest name and time win */
  save(sub: PushSub & { ipHash: string }): Promise<void>;
  /** how many subscriptions this IP hash saved since then */
  countSince(ipHash: string, since: Date): Promise<number>;
  remove(endpoint: string, trackId: string): Promise<void>;
  /**
   * Subscriptions on this board that `name`'s new `totalMs` just passed: their
   * best is slower than it but no slower than `name`'s best before this run
   * (`prevMs`, null if none). Not `name` itself, and none pushed since `quietSince`.
   */
  passed(trackId: string, ruleset: string, name: string, totalMs: number, prevMs: number | null, quietSince: Date, limit: number): Promise<PushSub[]>;
  markNotified(endpoints: string[], trackId: string, at: Date): Promise<void>;
}

/** at most this many pushes per post, and one per subscription per QUIET_MS */
export const MAX_PUSHES = 20;
export const QUIET_MS = 60 * 60 * 1000;
/** subscriptions one IP may save per hour */
export const SUBSCRIBE_LIMIT = 20;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}

function time(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  return `${Math.floor(t / 60000)}:${String(Math.floor((t % 60000) / 1000)).padStart(2, '0')}.${String(t % 1000).padStart(3, '0')}`;
}

/** What the phone shows. `url` opens that day's board. */
export function pushMessage(by: string, sub: Pick<PushSub, 'trackId' | 'totalMs'>, now = Date.now()) {
  const day = sub.trackId === dailyId(todayUtc(now)) ? "today's Kart Racer track" : `the ${dailyDate(sub.trackId)} Kart Racer daily`;
  return {
    title: `${by} beat your daily time`,
    body: `${by} beat your ${time(sub.totalMs)} on ${day}. Race back?`,
    url: `/?daily=${dailyDate(sub.trackId) ?? ''}`,
    tag: sub.trackId,
  };
}

/**
 * GET: `{ configured, key }` (the VAPID public key the browser subscribes with).
 * POST `{ trackId, ruleset, name, totalMs, subscription: { endpoint, keys: { p256dh, auth } } }`
 * saves one; `{ unsubscribe: true, trackId, endpoint }` drops it.
 */
export async function handlePush(
  req: Request,
  db: PushDb | null,
  keys: VapidKeys | null,
  ipHash: () => Promise<string>,
  now = Date.now(),
): Promise<Response> {
  if (req.method === 'GET') return json(200, db && keys ? { configured: true, key: keys.publicKey } : { configured: false });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  if (!db || !keys) return json(503, { error: 'Push is not set up' });
  try {
    const text = await req.text();
    if (text.length > 4000) return json(413, { error: 'Too large' });
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
      if (!body || typeof body !== 'object') throw new Error();
    } catch {
      return json(400, { error: 'Expected JSON' });
    }
    const trackId = String(body.trackId ?? '');
    if (body.unsubscribe === true) {
      const endpoint = String(body.endpoint ?? '');
      if (!pushEndpointOk(endpoint)) return json(422, { error: 'Bad endpoint' });
      await db.remove(endpoint, trackId);
      return json(200, { ok: true });
    }
    // today's daily only: a push says "today's", and older boards go quiet
    const rule = trackId === dailyId(todayUtc(now)) ? dailyRule(trackId, now) : undefined;
    if (!rule) return json(422, { error: "Only today's daily" });
    if (body.ruleset !== rule.ruleset) return json(409, { error: 'Your game is out of date: reload' });
    const name = cleanName(String(body.name ?? ''));
    if (!name || name !== body.name) return json(422, { error: 'Bad name' });
    const totalMs = body.totalMs;
    if (typeof totalMs !== 'number' || !Number.isInteger(totalMs) || totalMs < 1000 || totalMs > 1_800_000) return json(422, { error: 'Bad time' });
    const s = body.subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
    const target: PushTarget = { endpoint: String(s?.endpoint ?? ''), p256dh: String(s?.keys?.p256dh ?? ''), auth: String(s?.keys?.auth ?? '') };
    if (!pushEndpointOk(target.endpoint) || !validTarget(target)) return json(422, { error: 'Bad subscription' });
    const ip = await ipHash();
    if ((await db.countSince(ip, new Date(now - 60 * 60 * 1000))) >= SUBSCRIBE_LIMIT) return json(429, { error: 'Too many, try again later' });
    await db.save({ ...target, trackId, ruleset: rule.ruleset, name, totalMs, ipHash: ip });
    return json(201, { ok: true });
  } catch (e) {
    console.error('push api', e);
    return json(500, { error: 'Something went wrong' });
  }
}

export interface Pusher {
  /** a daily post by `name` with `totalMs`; `prevMs` is their best there before it */
  passed(trackId: string, ruleset: string, name: string, totalMs: number, prevMs: number | null): Promise<void>;
}

/** Notify everyone a daily post just passed (rate-limited per subscription). */
export function pusher(db: PushDb, keys: VapidKeys, send: (t: PushTarget, payload: unknown, k: VapidKeys) => Promise<PushResult> = sendPush): Pusher {
  return {
    async passed(trackId, ruleset, name, totalMs, prevMs) {
      const now = Date.now();
      const subs = await db.passed(trackId, ruleset, name, totalMs, prevMs, new Date(now - QUIET_MS), MAX_PUSHES);
      if (!subs.length) return;
      const results = await Promise.all(subs.map((s) => send(s, pushMessage(name, s), keys)));
      const sent: string[] = [];
      for (const [i, r] of results.entries()) {
        const s = subs[i]!;
        if (r === 'sent') sent.push(s.endpoint);
        else if (r === 'gone') await db.remove(s.endpoint, s.trackId);
      }
      if (sent.length) await db.markNotified(sent, trackId, new Date(now));
    },
  };
}
