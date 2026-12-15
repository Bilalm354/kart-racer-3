import { cleanName, type BotLevel, type ScoreMode } from '../shared/scoreRules';
import { load, save } from './storage';
import { asGhost } from './challenges';
import type { GhostLap } from '../sim/ghost';

export { cleanName, NAME_MAX } from '../shared/scoreRules';
export type { ScoreMode } from '../shared/scoreRules';

/** 'tt': the Time Trial board (3-lap totals, ghosts); 'laps': best laps from every mode. */
export type BoardKind = 'tt' | 'laps';

export interface ScoreEntry {
  /** where the lap was set; rows saved before modes existed are Time Trial */
  mode?: ScoreMode;
  /** a global board time with a stored replay: its ghost can be raced */
  id?: number;
  name: string;
  totalMs: number;
  bestLapMs: number;
  createdAt: string;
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
  /** the All tracks board: every track's run, each with its replay */
  runs?: { trackId: string; lapTimes: number[]; replay: unknown }[];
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
  /** a board on a track under the given ruleset (sim/ruleset.ts), fastest first */
  top(trackId: string, ruleset: string, limit?: number, board?: BoardKind): Promise<ScoreEntry[]>;
  submit(trackId: string, entry: ScoreSubmit): Promise<void>;
  /** the best lap of board time `id` as a ghost, if this board keeps them */
  ghost(trackId: string, ruleset: string, id: number): Promise<GhostLap | null>;
}

/** The server refused this score (bad name, rate limit…): show the reason, keep using the server. */
export class ScoreRejected extends Error {}

/** Times below this can't be real for any track; a cheap sanity check. */
export const MIN_PLAUSIBLE_MS = 10_000;

const byLap = (a: ScoreEntry, b: ScoreEntry) => a.bestLapMs - b.bestLapMs || a.createdAt.localeCompare(b.createdAt);

export class LocalLeaderboard implements LeaderboardService {
  readonly kind = 'local' as const;
  readonly label = 'This device';

  async top(trackId: string, ruleset: string, limit = 10, board: BoardKind = 'tt'): Promise<ScoreEntry[]> {
    const all = load<ScoreEntry[]>(`lb:${trackId}:${ruleset}`, []);
    if (board === 'tt') return all.filter((e) => (e.mode ?? 'tt') === 'tt').sort((a, b) => a.totalMs - b.totalMs).slice(0, limit);
    const best = new Map<string, ScoreEntry>();
    for (const e of all) {
      const key = e.name.toLowerCase();
      const had = best.get(key);
      if (!had || e.bestLapMs < had.bestLapMs) best.set(key, e);
    }
    return [...best.values()].sort(byLap).slice(0, limit);
  }

  async submit(trackId: string, entry: ScoreSubmit): Promise<void> {
    const name = cleanName(entry.name);
    if (!name || entry.totalMs < MIN_PLAUSIBLE_MS) throw new Error('Invalid score');
    const key = `lb:${trackId}:${entry.ruleset}`;
    const all = load<ScoreEntry[]>(key, []);
    all.push({ mode: entry.mode, name, totalMs: entry.totalMs, bestLapMs: entry.bestLapMs, createdAt: new Date().toISOString() });
    // keep each board's best 50
    const tt = all.filter((e) => (e.mode ?? 'tt') === 'tt').sort((a, b) => a.totalMs - b.totalMs).slice(0, 50);
    const rest = all.filter((e) => !tt.includes(e)).sort(byLap).slice(0, 50);
    save(key, [...tt, ...rest]);
  }

  /** this device keeps only your own best lap's ghost (game.ts), not one per board time */
  async ghost(): Promise<GhostLap | null> {
    return null;
  }
}

/** Global leaderboard through the /api/scores serverless function (api/scores.ts). */
export class ApiLeaderboard implements LeaderboardService {
  readonly kind = 'global' as const;
  readonly label = 'Global';

  constructor(private readonly base = '/api/scores') {}

  // the server lists its own current ruleset, which matches this build's
  async top(trackId: string, _ruleset: string, limit = 10, board: BoardKind = 'tt'): Promise<ScoreEntry[]> {
    const res = await fetch(`${this.base}?track=${encodeURIComponent(trackId)}&limit=${limit}${board === 'laps' ? '&board=laps' : ''}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`scores ${res.status}`);
    const data = (await res.json()) as { entries: ScoreEntry[]; configured?: boolean };
    if (data.configured === false) throw new Error('global leaderboard not set up');
    if (!Array.isArray(data.entries)) throw new Error('bad scores response');
    return data.entries;
  }

  async submit(trackId: string, entry: ScoreSubmit): Promise<void> {
    const res = await fetch(this.base, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ trackId, ...entry, name: cleanName(entry.name) }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return;
    const msg = await res.json().then((d: { error?: string }) => d.error, () => undefined);
    if (res.status >= 400 && res.status < 500 && msg) throw new ScoreRejected(msg);
    throw new Error(`scores ${res.status}`);
  }

  async ghost(trackId: string, ruleset: string, id: number): Promise<GhostLap | null> {
    const res = await fetch(`${this.base}?ghost=${id}`, { signal: AbortSignal.timeout(8000) });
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
export class FallbackLeaderboard implements LeaderboardService {
  readonly local = new LocalLeaderboard();
  private failed = false;

  constructor(private readonly remote: LeaderboardService | null) {}

  get kind() {
    return this.remote && !this.failed ? this.remote.kind : 'local';
  }

  get label() {
    return this.remote && !this.failed ? this.remote.label : this.local.label;
  }

  async top(trackId: string, ruleset: string, limit = 10, board: BoardKind = 'tt'): Promise<ScoreEntry[]> {
    if (this.remote && !this.failed) {
      try {
        return await this.remote.top(trackId, ruleset, limit, board);
      } catch (e) {
        console.info('Global leaderboard unavailable, using this device', e);
        this.failed = true;
      }
    }
    return this.local.top(trackId, ruleset, limit, board);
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
