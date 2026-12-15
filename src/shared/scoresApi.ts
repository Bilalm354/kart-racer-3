/**
 * The /api/scores request handler, written against a small Db interface so
 * it can be unit tested without a database. api/scores.ts plugs in Neon.
 * Uses only web-standard Request/Response/crypto (Node 20+ and browsers).
 */
import { TRACK_RULES } from './trackRules.js';
import { MAX_REPLAY_BYTES, validateSubmission, type ScoreMode, type ScoreSubmission } from './scoreRules.js';
import type { RunReplayOptions } from '../sim/replay.js';
import { verifyReplay as realVerify, type VerifyReplay } from './verifyReplay.js';

export interface ScoreRow {
  /** where the lap was set (shown as a tag) */
  mode: ScoreMode;
  name: string;
  totalMs: number;
  bestLapMs: number;
  createdAt: string;
}

export interface Db {
  /**
   * Best lap per name on a track under one ruleset, fastest lap first. Bot-race
   * rows count only if they were set against the current bots (`ai`).
   */
  top(trackId: string, ruleset: string, ai: string, limit: number): Promise<ScoreRow[]>;
  /** how many scores this IP hash posted since the given time */
  countSince(ipHash: string, since: Date): Promise<number>;
  /** `ai`: the bots' fingerprint, for a bot race (null otherwise) */
  insert(row: ScoreSubmission & { bestLapMs: number; ipHash: string; ai: string | null }): Promise<void>;
}

export const RATE_LIMITS = [
  { windowMs: 10 * 60 * 1000, max: 6 },
  { windowMs: 24 * 60 * 60 * 1000, max: 40 },
];
const MAX_BODY_BYTES = MAX_REPLAY_BYTES + 4_000;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

/** Client IP as Vercel reports it. Only its salted hash is ever stored. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  return (fwd?.split(',')[0] ?? req.headers.get('x-real-ip') ?? 'unknown').trim();
}

export async function hashIp(ip: string, salt: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${ip}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** How to re-run a submission's replay: its laps, plus the bots or the grid seat its mode raced with. */
export function verifyOptionsFor(v: Pick<ScoreSubmission, 'mode' | 'difficulty' | 'slot' | 'lapTimes'>): RunReplayOptions {
  return {
    laps: v.lapTimes.length,
    ...(v.mode === 'bots' ? { rivals: v.difficulty } : {}),
    ...(v.mode === 'online' ? { grid: { size: 2, slot: v.slot ?? 0 } } : {}),
  };
}

/**
 * `verify` re-simulates the replay (see verifyReplay.ts); tests may swap in a
 * fake to keep unrelated cases fast.
 */
export async function handleScores(
  req: Request,
  db: Db | null,
  salt = 'kart-racer-3',
  verify: VerifyReplay = realVerify,
): Promise<Response> {
  // No database yet: listing answers quietly (no red console error for players)
  // and the game keeps scores on the device.
  if (!db) {
    return req.method === 'GET'
      ? json(200, { configured: false, entries: [] })
      : json(503, { error: 'Leaderboard database is not configured' });
  }
  try {
    if (req.method === 'GET') {
      const url = new URL(req.url);
      const track = url.searchParams.get('track') ?? '';
      if (!Object.hasOwn(TRACK_RULES, track)) return json(400, { error: 'Unknown track' });
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 10));
      const rule = TRACK_RULES[track]!;
      const entries = await db.top(track, rule.ruleset, rule.ai, limit);
      return json(200, { entries }, { 'cache-control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=60' });
    }
    if (req.method === 'POST') {
      const length = Number(req.headers.get('content-length') ?? 0);
      if (length > MAX_BODY_BYTES) return json(413, { error: 'Too large' });
      const text = await req.text();
      if (text.length > MAX_BODY_BYTES) return json(413, { error: 'Too large' });
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return json(400, { error: 'Expected JSON' });
      }
      const check = validateSubmission(body);
      if (!check.ok) return json(422, { error: check.error });
      const ipHash = await hashIp(clientIp(req), salt);
      const now = Date.now();
      for (const { windowMs, max } of RATE_LIMITS) {
        if ((await db.countSince(ipHash, new Date(now - windowMs))) >= max) {
          return json(429, { error: 'Too many times posted, try again later' }, { 'retry-after': String(windowMs / 1000) });
        }
      }
      // Only after the cheap checks: re-running a race costs real CPU.
      if (check.value.replay === undefined) return json(422, { error: 'A replay is required' });
      const v = check.value;
      const verdict = verify(v.trackId, v.lapTimes, v.replay, verifyOptionsFor(v));
      if (!verdict.ok) return json(422, { error: verdict.error });
      await db.insert({ ...v, ipHash, ai: v.mode === 'bots' ? TRACK_RULES[v.trackId]!.ai : null });
      return json(201, { ok: true });
    }
    return json(405, { error: 'Method not allowed' }, { allow: 'GET, POST' });
  } catch (e) {
    console.error('scores api', e);
    return json(500, { error: 'Something went wrong' });
  }
}
