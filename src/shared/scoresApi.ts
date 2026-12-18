/**
 * The /api/scores request handler, written against a small Db interface so
 * it can be unit tested without a database. api/scores.ts plugs in Neon.
 * Uses only web-standard Request/Response/crypto (Node 20+ and browsers).
 */
import { TRACK_RULES } from './trackRules.js';
import { ALL_TRACKS, boardRuleset, MAX_REPLAY_BYTES, rampageTrack, validateRampage, validateSeries, validateSubmission, type ScoreMode, type ScoreSubmission, type SeriesRun } from './scoreRules.js';
import type { RunReplayOptions } from '../sim/replay.js';
import { verifyRampage as realVerifyRampage, verifyReplay as realVerify, type VerifyRampage, type VerifyReplay } from './verifyReplay.js';
import { rulesWith } from './dailyRules.js';
import { isOpenDaily } from '../track/daily.js';
import type { Pusher } from './pushApi.js';

export interface ScoreRow {
  /** the stored run's id, for its ghost (GET ?run=id); Time Trial rows only */
  id?: number;
  /** where the run was set (the board shows it as a tag) */
  mode: ScoreMode;
  name: string;
  totalMs: number;
  bestLapMs: number;
  createdAt: string;
  /** a Rampage board's row: the points */
  score?: number;
}

export interface Db {
  /**
   * A track's board (or All tracks): best 3-lap total per name from every mode
   * under one ruleset, fastest first. Bot-race rows count only if they were set
   * against the current bots (`ai`).
   */
  top(trackId: string, ruleset: string, ai: string, limit: number): Promise<ScoreRow[]>;
  /** a Rampage board: best score per name, highest first (tie: earliest) */
  topPoints(trackId: string, ruleset: string, limit: number): Promise<ScoreRow[]>;
  /** how many scores this IP hash posted since the given time */
  countSince(ipHash: string, since: Date): Promise<number>;
  /** `ai`: the bots' fingerprint, for a bot race (null otherwise) */
  insert(row: ScoreSubmission & { bestLapMs: number; ipHash: string; ai: string | null }): Promise<void>;
  /** one stored run, with its replay, to rebuild its ghost */
  /** `name`'s best total on a board (any case), null if none; only needed with push */
  bestOf?(trackId: string, ruleset: string, name: string): Promise<number | null>;
  /**
   * Rows `from` (a made-up "Racer 1234") posted on this board from the same IP,
   * or with this very replay, take the name `to`: naming yourself after an
   * auto-post moves that row instead of leaving a duplicate.
   */
  rename?(trackId: string, ruleset: string, from: string, to: string, ipHash: string, replay: unknown): Promise<void>;
  run(id: number): Promise<{ trackId: string; ruleset: string; mode: ScoreMode; lapTimes: number[]; replay: unknown } | null>;
}

/** A Rampage board from stored rows, as the database ranks it: best score per name, highest first, tie → earliest (memory stand-ins). */
export function rankPoints(rows: readonly (ScoreRow & { trackId: string; ruleset: string })[], trackId: string, ruleset: string, limit: number): ScoreRow[] {
  const best = new Map<string, ScoreRow>();
  const better = (a: ScoreRow, b: ScoreRow) => (b.score ?? 0) - (a.score ?? 0) || a.createdAt.localeCompare(b.createdAt);
  for (const r of rows) {
    if (r.trackId !== trackId || r.ruleset !== ruleset || r.score === undefined || r.score === null) continue;
    const k = r.name.toLowerCase();
    const had = best.get(k);
    if (!had || better(r, had) < 0) best.set(k, r);
  }
  return [...best.values()].sort(better).slice(0, limit)
    .map(({ name, score, totalMs, bestLapMs, createdAt }) => ({ mode: 'rampage', name, score, totalMs, bestLapMs, createdAt }));
}

export const RATE_LIMITS = [
  { windowMs: 10 * 60 * 1000, max: 6 },
  { windowMs: 24 * 60 * 60 * 1000, max: 40 },
];
const MAX_BODY_BYTES = MAX_REPLAY_BYTES + 4_000;
/** an All tracks entry carries a replay per track */
const MAX_SERIES_BYTES = MAX_REPLAY_BYTES * Object.keys(TRACK_RULES).length + 8_000;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

/** Client IP as Vercel reports it. Only its salted hash is ever stored. */
export function clientIp(req: Request): string {
  const raw =
    req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return raw || 'unknown';
}

export async function hashIp(ip: string, salt: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${ip}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** How to re-run a submission's replay: its laps, plus the bots or the grid seat its mode raced with. */
export function verifyOptionsFor(v: Pick<ScoreSubmission, 'mode' | 'difficulty' | 'slot' | 'gridSize' | 'lapTimes'>): RunReplayOptions {
  return {
    laps: v.lapTimes.length,
    ...(v.mode === 'bots' ? { rivals: v.difficulty } : {}),
    ...(v.mode === 'online' ? { grid: { size: v.gridSize ?? 2, slot: v.slot ?? 0 } } : {}),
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
  push: Pusher | null = null,
  verifyPoints: VerifyRampage = realVerifyRampage,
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
      if (url.searchParams.has('run')) return await ghostOf(db, url.searchParams.get('run'), verify);
      if (url.searchParams.has('ghost')) return await ghostOf(db, url.searchParams.get('ghost'), verify);
      const track = url.searchParams.get('track') ?? '';
      const rules = rulesWith(track);
      const ruleset = boardRuleset(track, rules);
      if (!ruleset) return json(400, { error: 'Unknown track' });
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 10));
      const ai = Object.hasOwn(rules, track) ? rules[track]!.ai : '';
      const entries = rampageTrack(track) ? await db.topPoints(track, ruleset, limit) : await db.top(track, ruleset, ai, limit);
      return json(200, { entries }, { 'cache-control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=60' });
    }
    if (req.method === 'POST') {
      const length = Number(req.headers.get('content-length') ?? 0);
      if (length > MAX_SERIES_BYTES) return json(413, { error: 'Too large' });
      const text = await req.text();
      if (text.length > MAX_SERIES_BYTES) return json(413, { error: 'Too large' });
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return json(400, { error: 'Expected JSON' });
      }
      const series = (body as { trackId?: unknown } | null)?.trackId === ALL_TRACKS;
      if (!series && text.length > MAX_BODY_BYTES) return json(413, { error: 'Too large' });
      const trackId = String((body as { trackId?: unknown } | null)?.trackId ?? '');
      const rampage = (body as { mode?: unknown } | null)?.mode === 'rampage';
      const check = series ? validateSeries(body) : rampage ? validateRampage(body) : validateSubmission(body, rulesWith(trackId));
      if (!check.ok) return json(422, { error: check.error });
      // a daily is a Time Trial only
      if (isOpenDaily(trackId) && check.value.mode !== 'tt') return json(422, { error: 'Unknown mode' });
      const ipHash = await hashIp(clientIp(req), salt);
      const now = Date.now();
      for (const { windowMs, max } of RATE_LIMITS) {
        if ((await db.countSince(ipHash, new Date(now - windowMs))) >= max) {
          return json(429, { error: 'Too many times posted, try again later' }, { 'retry-after': String(windowMs / 1000) });
        }
      }
      // Only after the cheap checks: re-running a race costs real CPU.
      if (check.value.replay === undefined) return json(422, { error: 'A replay is required' });
      const runs = series ? (check as { runs?: SeriesRun[] }).runs : undefined;
      if (runs) {
        for (const run of runs) {
          const verdict = verify(run.trackId, run.lapTimes, run.replay);
          if (!verdict.ok) return json(422, { error: verdict.error });
        }
      } else if (rampage) {
        const verdict = verifyPoints(check.value.trackId, check.value.score!, check.value.replay);
        if (!verdict.ok) return json(422, { error: verdict.error });
      } else {
        const v = check.value;
        const verdict = verify(v.trackId, v.lapTimes, v.replay, verifyOptionsFor(v));
        if (!verdict.ok) return json(422, { error: verdict.error });
      }
      const v = check.value;
      // naming yourself after an auto-post: that row takes the name (first, so its best counts below)
      if (v.was && db.rename) await db.rename(v.trackId, v.ruleset, v.was, v.name, ipHash, v.replay);
      // a daily post can pass people who asked to be told (pushApi.ts)
      const daily = push && db.bestOf && isOpenDaily(v.trackId) ? push : null;
      const prevMs = daily ? await db.bestOf!(v.trackId, v.ruleset, v.name) : null;
      const row = { ...v };
      delete row.was;
      await db.insert({ ...row, ipHash, ai: v.mode === 'bots' ? (TRACK_RULES[v.trackId]?.ai ?? null) : null });
      if (daily && (prevMs === null || v.totalMs < prevMs)) {
        try {
          await daily.passed(v.trackId, v.ruleset, v.name, v.totalMs, prevMs);
        } catch (e) {
          console.error('push', e); // the time is saved either way
        }
      }
      return json(201, { ok: true });
    }
    return json(405, { error: 'Method not allowed' }, { allow: 'GET, POST' });
  } catch (e) {
    console.error('scores api', e);
    return json(500, { error: 'Something went wrong' });
  }
}

/**
 * GET ?run=<id>: a board time's whole run as a ghost, re-simulated here
 * from the stored replay (so it can't be faked). A run never changes, so the
 * answer caches for a long time; runs under older rules are gone.
 */
async function ghostOf(db: Db, raw: string | null, verify: VerifyReplay): Promise<Response> {
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) return json(400, { error: 'Bad ghost id' });
  const run = await db.run(id);
  // only Time Trial runs: they re-run alone (a bot race needs its bots)
  if (!run || run.mode !== 'tt' || run.replay === null || run.replay === undefined || rulesWith(run.trackId)[run.trackId]?.ruleset !== run.ruleset) {
    return json(404, { error: 'No ghost for that time' });
  }
  const verdict = verify(run.trackId, run.lapTimes, run.replay, { ghost: true });
  if (!verdict.ok || !verdict.ghost) return json(404, { error: 'No ghost for that time' });
  return json(200, { trackId: run.trackId, ruleset: run.ruleset, ghost: verdict.ghost }, {
    'cache-control': 'public, max-age=86400, s-maxage=604800, immutable',
  });
}
