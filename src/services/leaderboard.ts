import { cleanName, type BotLevel, type ScoreMode } from '../shared/scoreRules';
import { load, save } from './storage';
import { asGhost } from './challenges';
import type { GhostLap } from '../sim/ghost';

export { cleanName } from '../shared/scoreRules';
export type { ScoreMode } from '../shared/scoreRules';

export interface ScoreEntry {
  /** where the run was set; rows saved before modes existed are Time Trial */
  mode?: ScoreMode;
  /** a global Time Trial time with a stored replay: its ghost can be raced */
  id?: number;
  name: string;
  totalMs: number;
  bestLapMs: number;
  createdAt: string;
  /** a Rampage board's row: its points (the board ranks these, highest first) */
  score?: number;
}

export interface ScoreSubmit {
  mode: ScoreMode;
  /** bots: the difficulty raced */
  difficulty?: BotLevel;
  /** online: this player's place on the grid, and the karts on it */
  slot?: number;
  gridSize?: number;
  /** the track's ruleset fingerprint the time was set under */
  ruleset: string;
  name: string;
  totalMs: number;
  bestLapMs: number;
  lapTimes: number[];
  /** input replay (sim/replay.ts) so the server can keep proof of the run */
  replay?: unknown;
  /** the made-up "Racer 1234" this device posted under before: its rows take the new name */
  was?: string;
  /** the All tracks board: every track's run, each with its replay */
  runs?: { trackId: string; lapTimes: number[]; replay: unknown }[];
  /** a Rampage: the points scored */
  score?: number;
}

/**
 * Where time-trial times are kept. The game only talks to this interface, so
 * the backend can change (this device, the /api/scores function, anything
 * else later) without touching gameplay code.
 */
export interface LeaderboardService {
  readonly kind: 'local' | 'global';
  /** shown in the UI */
  readonly label: string;
  /** a track's board under the given ruleset (sim/ruleset.ts): best 3-lap total per name from every mode, fastest first */
  top(trackId: string, ruleset: string, limit?: number): Promise<ScoreEntry[]>;
  submit(trackId: string, entry: ScoreSubmit): Promise<void>;
  /** board time `id`'s whole run as a ghost, if this board keeps them */
  ghost(trackId: string, ruleset: string, id: number): Promise<GhostLap | null>;
}

/** The server refused this score (bad name, rate limit…): show the reason, keep using the server. */
export class ScoreRejected extends Error {}

/** Times below this can't be real for any track; a cheap sanity check. */
const MIN_PLAUSIBLE_MS = 10_000;

/** Board order: most points on a Rampage board, else the fastest total; ties go to the earlier. */
export const byRank = (a: Pick<ScoreEntry, 'totalMs' | 'score' | 'createdAt'>, b: Pick<ScoreEntry, 'totalMs' | 'score' | 'createdAt'>) =>
  (a.score !== undefined || b.score !== undefined ? (b.score ?? 0) - (a.score ?? 0) : a.totalMs - b.totalMs) || a.createdAt.localeCompare(b.createdAt);
const byTotal = byRank;

/**
 * The CDN keeps a board for up to ~70 s (s-maxage 10 + stale-while-revalidate
 * 60, scoresApi.ts). For this long after a post, this device asks past the
 * cache and keeps its own new time on the board, so a fresh best never shows
 * an older one. Longer than the cache, short enough that a time the server later
 * retires (bot rows after an AI change) doesn't linger.
 */
export const RECENT_POST_MS = 3 * 60 * 1000;

/** What this device last posted to a board, kept for `RECENT_POST_MS`. */
export interface RecentPost {
  mode: ScoreMode;
  name: string;
  totalMs: number;
  bestLapMs: number;
  /** epoch ms */
  at: number;
  /** the made-up name this post took over: hidden from a board the CDN cached before */
  was?: string;
  /** a Rampage post's points */
  score?: number;
}

/** The board with this device's recent post in it, if the board (maybe a cached copy) has an older time for that name. */
export function withRecentPost(entries: ScoreEntry[], post: RecentPost | null, limit: number, now = Date.now()): ScoreEntry[] {
  if (!post || now - post.at > RECENT_POST_MS || now < post.at) return entries;
  const was = post.was?.toLowerCase();
  if (was) entries = entries.filter((e) => e.name.toLowerCase() !== was);
  const key = post.name.toLowerCase();
  const had = entries.find((e) => e.name.toLowerCase() === key);
  if (had && (post.score !== undefined ? (had.score ?? 0) >= post.score : had.totalMs <= post.totalMs)) return entries;
  const mine: ScoreEntry = {
    mode: post.mode, name: post.name, totalMs: post.totalMs, bestLapMs: post.bestLapMs, createdAt: new Date(post.at).toISOString(),
    ...(post.score !== undefined ? { score: post.score } : {}),
  };
  return [...entries.filter((e) => e !== had), mine].sort(byTotal).slice(0, limit);
}

class LocalLeaderboard implements LeaderboardService {
  readonly kind = 'local' as const;
  readonly label = 'This device';

  async top(trackId: string, ruleset: string, limit = 10): Promise<ScoreEntry[]> {
    const all = load<ScoreEntry[]>(`lb:${trackId}:${ruleset}`, []);
    const best = new Map<string, ScoreEntry>();
    for (const e of all) {
      const key = e.name.toLowerCase();
      const had = best.get(key);
      if (!had || byTotal(e, had) < 0) best.set(key, e);
    }
    return [...best.values()].sort(byTotal).slice(0, limit);
  }

  async submit(trackId: string, entry: ScoreSubmit): Promise<void> {
    const name = cleanName(entry.name);
    if (!name || entry.totalMs < MIN_PLAUSIBLE_MS) throw new Error('Invalid score');
    const key = `lb:${trackId}:${entry.ruleset}`;
    const was = entry.was?.toLowerCase();
    const all = load<ScoreEntry[]>(key, []).map((e) => (was && e.name.toLowerCase() === was ? { ...e, name } : e));
    all.push({ mode: entry.mode, name, totalMs: entry.totalMs, bestLapMs: entry.bestLapMs, createdAt: new Date().toISOString(), ...(entry.score !== undefined ? { score: entry.score } : {}) });
    // keep the best 50
    save(key, all.sort(byTotal).slice(0, 50));
  }

  /** this device keeps only your own PB run's ghost (game.ts), not one per board time */
  async ghost(): Promise<GhostLap | null> {
    return null;
  }
}

const recentKey = (trackId: string, ruleset: string) => `recentpost:${trackId}:${ruleset}`;

/** Global leaderboard through the /api/scores serverless function (api/scores.ts). */
class ApiLeaderboard implements LeaderboardService {
  readonly kind = 'global' as const;
  readonly label = 'Global';

  constructor(private readonly base = '/api/scores') {}

  // the server lists its own current ruleset, which matches this build's
  async top(trackId: string, ruleset: string, limit = 10): Promise<ScoreEntry[]> {
    const now = Date.now();
    const post = load<RecentPost | null>(recentKey(trackId, ruleset), null);
    const recent = post !== null && now - post.at <= RECENT_POST_MS && now >= post.at;
    // just posted: a unique URL so the CDN fetches the board fresh (the server ignores `fresh`)
    const fresh = recent ? `&fresh=${now}` : '';
    const res = await fetch(`${this.base}?track=${encodeURIComponent(trackId)}&limit=${limit}${fresh}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`scores ${res.status}`);
    const data = (await res.json()) as { entries: ScoreEntry[]; configured?: boolean };
    if (data.configured === false) throw new Error('global leaderboard not set up');
    if (!Array.isArray(data.entries)) throw new Error('bad scores response');
    return withRecentPost(data.entries, post, limit, now);
  }

  async submit(trackId: string, entry: ScoreSubmit): Promise<void> {
    const res = await fetch(this.base, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ trackId, ...entry, name: cleanName(entry.name) }),
      // the server re-runs a Rampage with all 128 karts: a few seconds more
      signal: AbortSignal.timeout(entry.mode === 'rampage' ? 25_000 : 8000),
    });
    if (res.ok) {
      const key = recentKey(trackId, entry.ruleset);
      const name = cleanName(entry.name);
      const had = load<RecentPost | null>(key, null);
      // keep the better of two recent posts under one name
      const better = entry.score !== undefined ? entry.score > (had?.score ?? 0) : entry.totalMs < (had?.totalMs ?? Infinity);
      if (!had || had.name.toLowerCase() !== name.toLowerCase() || Date.now() - had.at > RECENT_POST_MS || better) {
        save(key, {
          mode: entry.mode, name, totalMs: entry.totalMs, bestLapMs: entry.bestLapMs, at: Date.now(),
          ...(entry.was ? { was: entry.was } : {}), ...(entry.score !== undefined ? { score: entry.score } : {}),
        } satisfies RecentPost);
      }
      return;
    }
    const msg = await res.json().then((d: { error?: string }) => d.error, () => undefined);
    if (res.status >= 400 && res.status < 500 && msg) throw new ScoreRejected(msg);
    throw new Error(`scores ${res.status}`);
  }

  async ghost(trackId: string, ruleset: string, id: number): Promise<GhostLap | null> {
    // ?run= is the whole run (?ghost= once meant the best lap, and caches for a week)
    const res = await fetch(`${this.base}?run=${id}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { trackId?: string; ruleset?: string; ghost?: unknown };
    // a ghost from other rules would drive a different track
    if (data.trackId !== trackId || data.ruleset !== ruleset) return null;
    return asGhost(data.ghost);
  }
}

/**
 * Uses the global leaderboard when the server answers, otherwise this device.
 * If the server is missing or fails, falls back to local so the game never
 * breaks (e.g. `npm run dev`, which has no /api, or no database configured).
 */
class FallbackLeaderboard implements LeaderboardService {
  readonly local = new LocalLeaderboard();
  private failed = false;

  constructor(private readonly remote: LeaderboardService | null) {}

  get kind() {
    return this.remote && !this.failed ? this.remote.kind : 'local';
  }

  get label() {
    return this.remote && !this.failed ? this.remote.label : this.local.label;
  }

  async top(trackId: string, ruleset: string, limit = 10): Promise<ScoreEntry[]> {
    if (this.remote && !this.failed) {
      try {
        return await this.remote.top(trackId, ruleset, limit);
      } catch (e) {
        console.info('Global leaderboard unavailable, using this device', e);
        this.failed = true;
      }
    }
    return this.local.top(trackId, ruleset, limit);
  }

  async ghost(trackId: string, ruleset: string, id: number): Promise<GhostLap | null> {
    if (!this.remote || this.failed) return null;
    try {
      return await this.remote.ghost(trackId, ruleset, id);
    } catch {
      return null;
    }
  }

  async submit(trackId: string, entry: ScoreSubmit): Promise<void> {
    await this.local.submit(trackId, entry);
    if (this.remote && !this.failed) {
      try {
        await this.remote.submit(trackId, entry);
      } catch (e) {
        if (e instanceof ScoreRejected) throw e;
        console.info('Could not reach the global leaderboard', e);
        this.failed = true;
      }
    }
  }
}

export function createLeaderboard(): FallbackLeaderboard {
  const off = import.meta.env.VITE_LEADERBOARD === 'local';
  return new FallbackLeaderboard(off ? null : new ApiLeaderboard());
}
