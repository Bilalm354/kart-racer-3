/**
 * Async challenges (docs/multiplayer-plan.md, phase 1), the request handler
 * behind /api/challenges, written against a small Db interface so it can be
 * unit tested without a database. api/challenges/*.ts plug in Neon.
 *
 *   POST /api/challenges           create: { trackId, ruleset, name, deviceId }
 *   GET  /api/challenges?c=CODE&d=DEVICE   board, your totals, leader's ghost
 *   POST /api/challenges/attempt   { code, ruleset, name, deviceId, lapTimes, replay }
 *
 * An attempt is a 3-lap race, ranked by total, as often as you like (the
 * per-IP rate limit is the only cap). The server re-simulates its
 * replay (verifyReplay.ts) and records the leader's ghost from that itself,
 * so neither the time nor the ghost can be faked. Imports use .js: Node runs
 * this file as an ES module.
 */
import { rankBoard, type RankAttempt } from './challengeRank.js';
import { CHALLENGE_DAYS, CHALLENGE_LAPS, normalizeCode, randomCode } from './challengeRules.js';
import { cleanName, MAX_REPLAY_BYTES, MAX_TOTAL_MS } from './scoreRules.js';
import { clientIp, hashIp } from './scoresApi.js';
import { TRACK_RULES } from './trackRules.js';
import { verifyReplay as realVerify, type VerifyReplay } from './verifyReplay.js';

export { CHALLENGE_DAYS, CHALLENGE_LAPS, CODE_LETTERS, normalizeCode, randomCode } from './challengeRules.js';
const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** a whole race's replay, as on the board */
export const MAX_ATTEMPT_BYTES = MAX_REPLAY_BYTES;
/** creates and attempts together, per IP */
export const CHALLENGE_RATE_LIMITS = [
  { windowMs: 10 * 60 * 1000, max: 30 },
  { windowMs: 24 * 60 * 60 * 1000, max: 200 },
];

export interface ChallengeRow {
  code: string;
  trackId: string;
  ruleset: string;
  creatorName: string;
  createdAt: string;
  expiresAt: string;
  /** laps per attempt: CHALLENGE_LAPS; older challenges were 1 and are closed */
  laps: number;
}

export interface AttemptRow {
  id: number;
  name: string;
  deviceHash: string;
  /** this device's 1st, 2nd, ... try */
  attempt: number;
  /** the run's total */
  totalMs: number;
  createdAt: string;
}

export interface ChallengeDb {
  getChallenge(code: string): Promise<ChallengeRow | null>;
  /** false if the code is taken */
  createChallenge(row: ChallengeRow & { creatorHash: string; ipHash: string }): Promise<boolean>;
  /** every attempt on a challenge, without replays or ghosts */
  attempts(code: string): Promise<AttemptRow[]>;
  ghost(attemptId: number): Promise<unknown>;
  /** false if that (code, device, attempt) is already stored */
  insertAttempt(row: {
    code: string; name: string; deviceHash: string; attempt: number; totalMs: number;
    replay: unknown; ghost: unknown; ipHash: string; createdAt: string;
  }): Promise<boolean>;
  /** challenges created plus attempts posted from this IP hash since then */
  countSince(ipHash: string, since: Date): Promise<number>;
}

export type ChallengeStatus = 'open' | 'expired' | 'stale';

/** What GET (and a successful POST) answers. */
export interface ChallengeView {
  code: string;
  trackId: string;
  /** the rules the challenge was made under */
  ruleset: string;
  /** the rules the server runs now: a client on another one must reload */
  current: string | null;
  creator: string;
  createdAt: string;
  expiresAt: string;
  /** server clock, so the game can show the time left whatever the phone's clock says */
  now: string;
  status: ChallengeStatus;
  /** each player's best total and how many runs they've done */
  board: { name: string; totalMs: number; tries: number; you: boolean }[];
  /** the asking device's totals, in the order they were set */
  mine: number[];
  /** the leader's best run, with its whole-run ghost */
  leader: { name: string; totalMs: number; ghost: unknown } | null;
}

export interface ChallengeOptions {
  salt?: string;
  verify?: VerifyReplay;
  /** ms since epoch; tests move it */
  now?: () => number;
  /** code generator; tests pin it */
  newCode?: () => string;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** Same rule as leaderboard names: returns the name, or null if it needed cleaning. */
function validName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = cleanName(raw);
  return name && name === raw.trim().replace(/\s+/g, ' ') ? name : null;
}

const deviceHash = (id: string, salt: string) => hashIp(`device:${id}`, salt);

function statusOf(ch: ChallengeRow, now: number): ChallengeStatus {
  if (TRACK_RULES[ch.trackId]?.ruleset !== ch.ruleset || ch.laps !== CHALLENGE_LAPS) return 'stale';
  return now >= Date.parse(ch.expiresAt) ? 'expired' : 'open';
}

async function view(db: ChallengeDb, ch: ChallengeRow, me: string | null, now: number): Promise<ChallengeView> {
  const attempts = await db.attempts(ch.code);
  const ranked = rankBoard(
    attempts.map((a): RankAttempt => ({ player: a.deviceHash, name: a.name, totalMs: a.totalMs, createdAt: a.createdAt })),
  );
  const top = ranked[0];
  let leader: ChallengeView['leader'] = null;
  if (top) {
    const best = attempts.find((a) => a.deviceHash === top.player && a.totalMs === top.totalMs && a.createdAt === top.bestAt);
    leader = { name: top.name, totalMs: top.totalMs, ghost: best ? await db.ghost(best.id) : null };
  }
  return {
    code: ch.code,
    trackId: ch.trackId,
    ruleset: ch.ruleset,
    current: TRACK_RULES[ch.trackId]?.ruleset ?? null,
    creator: ch.creatorName,
    createdAt: ch.createdAt,
    expiresAt: ch.expiresAt,
    now: new Date(now).toISOString(),
    status: statusOf(ch, now),
    board: ranked.map((r) => ({ name: r.name, totalMs: r.totalMs, tries: r.tries, you: r.player === me })),
    mine: attempts.filter((a) => a.deviceHash === me).sort((a, b) => a.attempt - b.attempt).map((a) => a.totalMs),
    leader,
  };
}

async function readJson(req: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; res: Response }> {
  const max = MAX_ATTEMPT_BYTES + 2_000;
  if (Number(req.headers.get('content-length') ?? 0) > max) return { ok: false, res: json(413, { error: 'Too large' }) };
  const text = await req.text();
  if (text.length > max) return { ok: false, res: json(413, { error: 'Too large' }) };
  try {
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, res: json(400, { error: 'Expected a JSON object' }) };
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, res: json(400, { error: 'Expected JSON' }) };
  }
}

async function rateLimited(db: ChallengeDb, ipHash: string, now: number): Promise<Response | null> {
  for (const { windowMs, max } of CHALLENGE_RATE_LIMITS) {
    if ((await db.countSince(ipHash, new Date(now - windowMs))) >= max) {
      return json(429, { error: 'Too many tries, have a break and come back later' }, { 'retry-after': String(windowMs / 1000) });
    }
  }
  return null;
}

/** CHALLENGE_LAPS whole-number lap times, none faster than the track allows, or null. */
export function plausibleLaps(raw: unknown, minLapMs: number): number[] | null {
  if (!Array.isArray(raw) || raw.length !== CHALLENGE_LAPS) return null;
  if (!raw.every((l) => Number.isInteger(l) && l >= minLapMs && l <= MAX_TOTAL_MS)) return null;
  const laps = raw as number[];
  return laps.reduce((a, l) => a + l, 0) <= MAX_TOTAL_MS ? laps : null;
}

const RELOAD = 'The game was updated. Reload the page to race this challenge';

export async function handleChallenges(req: Request, db: ChallengeDb | null, opts: ChallengeOptions = {}): Promise<Response> {
  const salt = opts.salt ?? 'kart-racer-3';
  const verify = opts.verify ?? realVerify;
  const clock = opts.now ?? Date.now;
  const makeCode = opts.newCode ?? randomCode;
  if (!db) return json(503, { error: 'Challenges need the online server, which is not set up here' });
  try {
    const url = new URL(req.url);
    const isAttempt = url.pathname.replace(/\/+$/, '').endsWith('/attempt');
    const now = clock();

    if (req.method === 'GET' && !isAttempt) {
      const code = normalizeCode(url.searchParams.get('c'));
      if (!code) return json(400, { error: 'Challenge codes are 4 letters' });
      const ch = await db.getChallenge(code);
      if (!ch) return json(404, { error: `No challenge called ${code}` });
      const d = url.searchParams.get('d');
      const me = d && DEVICE_RE.test(d) ? await deviceHash(d, salt) : null;
      return json(200, await view(db, ch, me, now));
    }
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, { allow: isAttempt ? 'POST' : 'GET, POST' });

    const parsed = await readJson(req);
    if (!parsed.ok) return parsed.res;
    const b = parsed.body;
    const name = validName(b.name);
    if (!name) return json(422, { error: 'Names are 1-16 letters, numbers, spaces, _ . -' });
    if (typeof b.deviceId !== 'string' || !DEVICE_RE.test(b.deviceId)) return json(422, { error: 'Missing device id' });
    const me = await deviceHash(b.deviceId, salt);
    const ipHash = await hashIp(clientIp(req), salt);

    if (!isAttempt) {
      // create
      const rule = typeof b.trackId === 'string' && Object.hasOwn(TRACK_RULES, b.trackId) ? TRACK_RULES[b.trackId] : undefined;
      if (!rule) return json(422, { error: 'Unknown track' });
      if (b.ruleset !== rule.ruleset) return json(422, { error: RELOAD });
      const limited = await rateLimited(db, ipHash, now);
      if (limited) return limited;
      const row: ChallengeRow = {
        code: '',
        trackId: b.trackId as string,
        ruleset: rule.ruleset,
        creatorName: name,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + CHALLENGE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
        laps: CHALLENGE_LAPS,
      };
      for (let i = 0; i < 8; i++) {
        row.code = makeCode();
        if (await db.createChallenge({ ...row, creatorHash: me, ipHash })) return json(201, await view(db, row, me, now));
      }
      return json(503, { error: 'Could not find a free code, try again' });
    }

    // attempt
    const code = normalizeCode(b.code);
    if (!code) return json(422, { error: 'Challenge codes are 4 letters' });
    const ch = await db.getChallenge(code);
    if (!ch) return json(404, { error: `No challenge called ${code}` });
    const rule = TRACK_RULES[ch.trackId];
    const status = statusOf(ch, now);
    if (status === 'expired') return json(410, { error: 'This challenge has closed' });
    if (status === 'stale') {
      return b.ruleset === rule?.ruleset
        ? json(409, { error: 'This challenge used older rules, so it is closed. Start a new one!' })
        : json(422, { error: RELOAD });
    }
    if (b.ruleset !== ch.ruleset) return json(422, { error: RELOAD });
    const lapTimes = plausibleLaps(b.lapTimes, rule!.minLapMs);
    if (!lapTimes) return Array.isArray(b.lapTimes) ? json(422, { error: 'Lap times are not plausible' }) : json(422, { error: RELOAD });
    const totalMs = lapTimes.reduce((a, l) => a + l, 0);
    if (JSON.stringify(b.replay ?? null).length > MAX_ATTEMPT_BYTES) return json(413, { error: 'Replay too large' });
    const done = (await db.attempts(code)).filter((a) => a.deviceHash === me).length;
    const limited = await rateLimited(db, ipHash, now);
    if (limited) return limited;
    // Only after the cheap checks: re-running a race costs real CPU.
    const verdict = verify(ch.trackId, lapTimes, b.replay, { laps: CHALLENGE_LAPS, ghost: true });
    if (!verdict.ok) return json(422, { error: verdict.error });
    const stored = await db.insertAttempt({
      code,
      name,
      deviceHash: me,
      attempt: done + 1,
      totalMs,
      replay: b.replay,
      ghost: verdict.ghost ?? null,
      ipHash,
      createdAt: new Date(now).toISOString(),
    });
    if (!stored) return json(409, { error: 'That attempt was already saved' });
    return json(201, await view(db, ch, me, now));
  } catch (e) {
    console.error('challenges api', e);
    return json(500, { error: 'Something went wrong' });
  }
}
