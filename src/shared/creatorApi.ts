/**
 * Race the creator (docs/multiplayer-plan.md, phase 2): the owner's best
 * 3-lap run per track (by total), and a "Challenge <owner>" that pings them on Discord.
 * Written against a small CreatorDb so it can be unit tested; api/creator/*
 * plug in Neon and the env.
 *
 *   GET  /api/creator?t=TRACK        owner's name, total and whole-run ghost on that track
 *                                    (+ `creator: true` if x-creator-key is right)
 *   POST /api/creator/ghost          { trackId, ruleset, lapTimes, replay } with x-creator-key:
 *                                    kept if it's the owner's fastest total there
 *   POST /api/creator/challenge      { trackId, ruleset, name, deviceId, lapTimes, replay, liveCode? }:
 *                                    a normal challenge with that run as attempt 1, then a ping
 *                                    (with a ?r= link to the live room the visitor waits in, if given)
 *   POST /api/creator/invite         { trackId, liveCode, name, deviceId }: ping the owner to join a
 *                                    live room (no lap needed; same rate limits as challenges)
 *
 * Every run is re-simulated (verifyReplay.ts), so neither the owner's ghost
 * nor a visitor's time can be faked. Imports use .js: Node runs this file.
 */
import { CHALLENGE_LAPS, normalizeCode } from './challengeRules.js';
import { handleChallenges, plausibleLaps, type ChallengeDb, type ChallengeView } from './challengesApi.js';
import { cleanName, MAX_REPLAY_BYTES } from './scoreRules.js';
import { clientIp, hashIp } from './scoresApi.js';
import { TRACK_RULES } from './trackRules.js';
import { verifyReplay as realVerify, type VerifyReplay } from './verifyReplay.js';
import { TRACKS } from '../track/tracks.js';

/** one ping per visitor (device or IP) an hour, and this many a day from everyone */
export const PING_LIMITS = { perVisitorMs: 60 * 60 * 1000, dayMax: 20 };
/** a creator key shorter than this counts as not set */
const MIN_KEY_LENGTH = 16;
const DEFAULT_CREATOR_NAME = 'Bilal';

export interface CreatorGhostRow {
  trackId: string;
  ruleset: string;
  /** the run's 3-lap total */
  totalMs: number;
  replay: unknown;
  ghost: unknown;
  updatedAt: string;
}

export interface CreatorDb {
  /** the owner's best CHALLENGE_LAPS run (older 1-lap rows don't count) */
  getGhost(trackId: string, ruleset: string): Promise<{ totalMs: number; ghost: unknown } | null>;
  /** stores it only if there's no run yet or it's faster; true if stored */
  putGhost(row: CreatorGhostRow): Promise<boolean>;
  addPing(row: { code: string; deviceHash: string; ipHash: string; createdAt: string }): Promise<void>;
  /** pings sent since then, from this visitor (device or IP) if given, else from everyone */
  pingsSince(since: Date, visitor?: { deviceHash: string; ipHash: string }): Promise<number>;
}

/** Posts the message (`url`: where tapping it should go); resolves false if it didn't go. */
export type Notify = (text: string, url?: string) => Promise<boolean>;

export interface CreatorOptions {
  /** env CREATOR_KEY */
  key?: string;
  /** env CREATOR_NAME */
  name?: string;
  /** env CREATOR_PINGS: "off" stops the pings */
  pings?: string;
  /** null: no webhook set up */
  notify?: Notify | null;
  salt?: string;
  verify?: VerifyReplay;
  now?: () => number;
  /** passed on to the challenge handler (tests pin codes) */
  newCode?: () => string;
}

/** What happened to the ping: sent, switched off / not set up, rate limited, or Discord said no. */
export type PingResult = 'sent' | 'off' | 'limited' | 'failed';

export interface CreatorView {
  name: string;
  trackId: string;
  /** the rules the server runs on this track now */
  ruleset: string | null;
  /** the owner's best 3-lap total */
  totalMs: number | null;
  ghost: unknown;
  /** the x-creator-key header was right */
  creator: boolean;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** "31.204s", "1:02.500" */
function lapText(ms: number): string {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}` : `${s.toFixed(3)}s`;
}

/** The Discord message. Only the name the player typed, no other personal data. */
export function pingText(o: { player: string; trackId: string; totalMs: number; creatorTotalMs: number; url: string; liveUrl?: string }): string {
  const track = TRACKS.find((t) => t.id === o.trackId)?.name ?? o.trackId;
  const diff = o.totalMs - o.creatorTotalMs;
  const vs = diff < 0 ? `${lapText(-diff)} faster than you` : diff > 0 ? `${lapText(diff)} behind you` : 'dead level with you';
  const live = o.liveUrl ? `\n🔴 Race them live in the next 10 minutes: ${o.liveUrl}` : '';
  return `🏁 **${o.player}** challenged you on ${track}: ${lapText(o.totalMs)} over 3 laps (${vs}). Unlimited tries, 7 days.\n${o.url}${live}`;
}

/** The ping for "Invite <owner>" from a live race lobby. */
function inviteText(o: { player: string; trackId: string; liveUrl: string }): string {
  const track = TRACKS.find((t) => t.id === o.trackId)?.name ?? o.trackId;
  return `🔴 **${o.player}** invites you to a live race on ${track}. They're waiting in the lobby (up to 10 minutes).\n${o.liveUrl}`;
}

/** A Discord webhook: one POST, mentions switched off so a name can't ping anyone. */
export function discordWebhook(url: string, fetcher: typeof fetch = fetch): Notify {
  return async (content) => {
    try {
      const res = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
}

/**
 * An ntfy.sh topic (https://ntfy.sh): a plain POST, shown as a phone push
 * that opens the challenge when tapped. The topic name is the only secret.
 * Priority high: ntfy's Android app only pops up and buzzes strongly from
 * there; default priority never pops up on screen, too late for a live race.
 */
export function ntfyTopic(topic: string, server = 'https://ntfy.sh', fetcher: typeof fetch = fetch): Notify {
  return async (text, url) => {
    try {
      const headers: Record<string, string> = { title: 'Kart Racer 3 challenge', tags: 'checkered_flag', markdown: 'yes', priority: 'high' };
      if (url) headers.click = url;
      const res = await fetcher(`${server.replace(/\/+$/, '')}/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers,
        // the link is the click action; keep the body to the message
        body: url ? text.replace(`\n${url}`, '') : text,
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
}

/** Every channel that's set up; true if any of them took it. */
export function allOf(notifiers: Notify[]): Notify | null {
  if (!notifiers.length) return null;
  return async (text, url) => (await Promise.all(notifiers.map((n) => n(text, url)))).some(Boolean);
}

async function sha(text: string): Promise<string> {
  return hashIp(text, 'creator-key');
}

/** Constant-time enough: compares hashes, never the key itself. */
async function isCreator(req: Request, key: string | undefined): Promise<boolean> {
  const given = req.headers.get('x-creator-key');
  if (!key || key.length < MIN_KEY_LENGTH || !given) return false;
  return (await sha(given)) === (await sha(key));
}

const RELOAD = 'The game was updated. Reload the page to race';

/**
 * Should this visitor's challenge ping the owner? Checks the off switch, the
 * webhook, and the rate limits (per visitor an hour, everyone a day).
 */
async function pingAllowed(
  db: CreatorDb, opts: Pick<CreatorOptions, 'pings' | 'notify'>, visitor: { deviceHash: string; ipHash: string }, now: number,
): Promise<'ok' | 'off' | 'limited'> {
  if (!opts.notify || opts.pings?.trim().toLowerCase() === 'off') return 'off';
  if ((await db.pingsSince(new Date(now - PING_LIMITS.perVisitorMs), visitor)) > 0) return 'limited';
  if ((await db.pingsSince(new Date(now - 24 * 60 * 60 * 1000))) >= PING_LIMITS.dayMax) return 'limited';
  return 'ok';
}

export async function handleCreator(
  req: Request, db: CreatorDb | null, challengeDb: ChallengeDb | null, opts: CreatorOptions = {},
): Promise<Response> {
  const salt = opts.salt ?? 'kart-racer-3';
  const verify = opts.verify ?? realVerify;
  const clock = opts.now ?? Date.now;
  const creatorName = opts.name?.trim() || DEFAULT_CREATOR_NAME;
  if (!db || !challengeDb) return json(503, { error: 'Racing the creator needs the online server, which is not set up here' });
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');
    const now = clock();

    if (req.method === 'GET' && path.endsWith('/creator')) {
      const trackId = url.searchParams.get('t') ?? '';
      const rule = Object.hasOwn(TRACK_RULES, trackId) ? TRACK_RULES[trackId] : undefined;
      if (!rule) return json(404, { error: 'Unknown track' });
      const g = await db.getGhost(trackId, rule.ruleset);
      const view: CreatorView = {
        name: creatorName, trackId, ruleset: rule.ruleset, totalMs: g?.totalMs ?? null, ghost: g?.ghost ?? null,
        creator: await isCreator(req, opts.key),
      };
      return json(200, view);
    }
    // the owner checks the ping channel works (key required, not rate limited beyond the key)
    if (path.endsWith('/creator/test')) {
      if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
      if (!(await isCreator(req, opts.key))) return json(401, { error: 'Wrong creator key' });
      if (!opts.notify) return json(200, { ping: 'off' satisfies PingResult });
      const ok = await opts.notify(`🏁 Test ping from Kart Racer 3. Challenges will arrive like this.\n${url.origin}/`, `${url.origin}/`);
      return json(200, { ping: (ok ? 'sent' : 'failed') satisfies PingResult });
    }
    // a visitor in a live lobby invites the owner: a ping with the room's link, nothing stored but the ping
    if (path.endsWith('/creator/invite')) {
      if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
      const text = await req.text();
      if (text.length > 2_000) return json(413, { error: 'Too large' });
      let b: Record<string, unknown>;
      try {
        b = JSON.parse(text) as Record<string, unknown>;
        if (!b || typeof b !== 'object' || Array.isArray(b)) return json(400, { error: 'Expected a JSON object' });
      } catch {
        return json(400, { error: 'Expected JSON' });
      }
      const trackId = typeof b.trackId === 'string' && Object.hasOwn(TRACK_RULES, b.trackId) ? b.trackId : null;
      if (!trackId) return json(422, { error: 'Unknown track' });
      const live = normalizeCode(b.liveCode);
      if (!live) return json(422, { error: 'Not a live race code' });
      if (typeof b.deviceId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(b.deviceId)) return json(422, { error: 'Bad device' });
      const player = cleanName(typeof b.name === 'string' ? b.name : '') || 'Someone';
      const visitor = { deviceHash: await hashIp(`device:${b.deviceId}`, salt), ipHash: await hashIp(clientIp(req), salt) };
      const allowed = await pingAllowed(db, opts, visitor, now);
      if (allowed !== 'ok') return json(200, { ping: allowed satisfies PingResult, creatorName });
      const liveUrl = `${url.origin}/?r=${live}`;
      const sent = await opts.notify!(inviteText({ player, trackId, liveUrl }), liveUrl);
      if (sent) await db.addPing({ code: live, ...visitor, createdAt: new Date(now).toISOString() });
      return json(200, { ping: (sent ? 'sent' : 'failed') satisfies PingResult, creatorName });
    }
    const isGhost = path.endsWith('/creator/ghost');
    const isChallenge = path.endsWith('/creator/challenge');
    if (!isGhost && !isChallenge) return json(404, { error: 'Not found' });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

    const max = MAX_REPLAY_BYTES + 2_000;
    const text = await req.text();
    if (text.length > max) return json(413, { error: 'Too large' });
    let b: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return json(400, { error: 'Expected a JSON object' });
      b = parsed as Record<string, unknown>;
    } catch {
      return json(400, { error: 'Expected JSON' });
    }
    const trackId = typeof b.trackId === 'string' && Object.hasOwn(TRACK_RULES, b.trackId) ? b.trackId : null;
    const rule = trackId ? TRACK_RULES[trackId] : undefined;
    if (!trackId || !rule) return json(422, { error: 'Unknown track' });
    if (b.ruleset !== rule.ruleset) return json(422, { error: RELOAD });
    const lapTimes = plausibleLaps(b.lapTimes, rule.minLapMs);
    if (!lapTimes) return json(422, { error: Array.isArray(b.lapTimes) ? 'Lap times are not plausible' : RELOAD });
    const totalMs = lapTimes.reduce((a, l) => a + l, 0);

    if (isGhost) {
      if (!opts.key || opts.key.length < MIN_KEY_LENGTH) return json(503, { error: 'CREATOR_KEY is not set up on the server' });
      if (!(await isCreator(req, opts.key))) return json(401, { error: 'Wrong creator key' });
      // a Time Trial, a challenge run or a creator run: all are 3 laps alone
      const verdict = verify(trackId, lapTimes, b.replay, { laps: CHALLENGE_LAPS, ghost: true });
      if (!verdict.ok) return json(422, { error: verdict.error });
      if (!verdict.ghost) return json(422, { error: 'No ghost came out of that replay' });
      const stored = await db.putGhost({
        trackId, ruleset: rule.ruleset, totalMs, replay: b.replay, ghost: verdict.ghost, updatedAt: new Date(now).toISOString(),
      });
      const best = await db.getGhost(trackId, rule.ruleset);
      return json(stored ? 201 : 200, { stored, totalMs: best?.totalMs ?? null });
    }

    // challenge: only after a run against the owner's ghost on this track
    const target = await db.getGhost(trackId, rule.ruleset);
    if (!target) return json(409, { error: `${creatorName} hasn't set a time on this track yet` });
    // the run is checked once here; the challenge handler then trusts this verdict
    const verdict = verify(trackId, lapTimes, b.replay, { laps: CHALLENGE_LAPS, ghost: true });
    if (!verdict.ok) return json(422, { error: verdict.error });
    const chOpts = { salt, now: clock, newCode: opts.newCode, verify: (() => verdict) as VerifyReplay };
    // only the headers the client IP comes from (not the old content-length)
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const h of ['x-vercel-forwarded-for', 'x-forwarded-for', 'x-real-ip']) {
      const v = req.headers.get(h);
      if (v) headers.set(h, v);
    }
    const forward = (path: string, body: object) =>
      handleChallenges(
        new Request(new URL(path, url), { method: 'POST', headers, body: JSON.stringify(body) }),
        challengeDb,
        chOpts,
      );
    const common = { ruleset: rule.ruleset, name: b.name, deviceId: b.deviceId };
    const made = await forward('/api/challenges', { ...common, trackId });
    if (made.status !== 201) return made;
    const ch = (await made.json()) as ChallengeView;
    const tried = await forward('/api/challenges/attempt', { ...common, code: ch.code, lapTimes, replay: b.replay });
    if (tried.status !== 201) return tried;
    const view = (await tried.json()) as ChallengeView;

    const visitor = { deviceHash: await hashIp(`device:${String(b.deviceId)}`, salt), ipHash: await hashIp(clientIp(req), salt) };
    let ping: PingResult = 'off';
    const allowed = await pingAllowed(db, opts, visitor, now);
    if (allowed === 'ok') {
      const link = `${url.origin}/?c=${view.code}`;
      // the visitor waits in a live room (docs/multiplayer-plan.md, phase 3) for the owner to join
      const live = normalizeCode(b.liveCode);
      const liveUrl = live ? `${url.origin}/?r=${live}` : undefined;
      // tapping the push opens the live room while it's waiting, else the challenge
      const sent = await opts.notify!(pingText({ player: view.board[0]?.name ?? 'Someone', trackId, totalMs, creatorTotalMs: target.totalMs, url: link, liveUrl }), liveUrl ?? link);
      if (sent) await db.addPing({ code: view.code, ...visitor, createdAt: new Date(now).toISOString() });
      ping = sent ? 'sent' : 'failed';
    } else {
      ping = allowed;
    }
    return json(201, { ...view, ping, creatorName });
  } catch (e) {
    console.error('creator api', e);
    return json(500, { error: 'Something went wrong' });
  }
}
