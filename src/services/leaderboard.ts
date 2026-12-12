import { load, save } from './storage';

export interface ScoreEntry {
  name: string;
  totalMs: number;
  bestLapMs: number;
  createdAt: string;
}

/**
 * Where race times are kept. The game only talks to this interface, so the
 * backend can change (localStorage now, Supabase when configured, anything
 * else later) without touching gameplay code.
 */
export interface LeaderboardService {
  readonly kind: 'local' | 'supabase';
  /** shown in the UI */
  readonly label: string;
  top(trackId: string, limit?: number): Promise<ScoreEntry[]>;
  submit(trackId: string, entry: Omit<ScoreEntry, 'createdAt'>): Promise<void>;
}

export const NAME_MAX = 16;

export function cleanName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, NAME_MAX);
}

/** Times below this can't be real for any track; a cheap sanity check. */
export const MIN_PLAUSIBLE_MS = 10_000;

export class LocalLeaderboard implements LeaderboardService {
  readonly kind = 'local' as const;
  readonly label = 'This device';

  async top(trackId: string, limit = 10): Promise<ScoreEntry[]> {
    return load<ScoreEntry[]>(`lb:${trackId}`, [])
      .sort((a, b) => a.totalMs - b.totalMs)
      .slice(0, limit);
  }

  async submit(trackId: string, entry: Omit<ScoreEntry, 'createdAt'>): Promise<void> {
    const name = cleanName(entry.name);
    if (!name || entry.totalMs < MIN_PLAUSIBLE_MS) throw new Error('Invalid score');
    const all = load<ScoreEntry[]>(`lb:${trackId}`, []);
    all.push({ ...entry, name, createdAt: new Date().toISOString() });
    all.sort((a, b) => a.totalMs - b.totalMs);
    save(`lb:${trackId}`, all.slice(0, 50));
  }
}

interface ScoreRow {
  player_name: string;
  total_ms: number;
  best_lap_ms: number;
  created_at: string;
}

/**
 * Global leaderboard on Supabase (table and policies in
 * supabase/migrations). Loaded lazily so players without it configured don't
 * download the client library.
 */
export class SupabaseLeaderboard implements LeaderboardService {
  readonly kind = 'supabase' as const;
  readonly label = 'Global';
  private client: Promise<import('@supabase/supabase-js').SupabaseClient>;

  constructor(url: string, anonKey: string) {
    this.client = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(url, anonKey, { auth: { persistSession: false } }),
    );
  }

  async top(trackId: string, limit = 10): Promise<ScoreEntry[]> {
    const db = await this.client;
    const { data, error } = await db
      .from('race_times')
      .select('player_name,total_ms,best_lap_ms,created_at')
      .eq('track_id', trackId)
      .order('total_ms', { ascending: true })
      .limit(limit);
    if (error) throw error;
    return (data as ScoreRow[]).map((r) => ({
      name: r.player_name,
      totalMs: r.total_ms,
      bestLapMs: r.best_lap_ms,
      createdAt: r.created_at,
    }));
  }

  async submit(trackId: string, entry: Omit<ScoreEntry, 'createdAt'>): Promise<void> {
    const name = cleanName(entry.name);
    if (!name || entry.totalMs < MIN_PLAUSIBLE_MS) throw new Error('Invalid score');
    const db = await this.client;
    const { error } = await db.from('race_times').insert({
      track_id: trackId,
      player_name: name,
      total_ms: Math.round(entry.totalMs),
      best_lap_ms: Math.round(entry.bestLapMs),
    });
    if (error) throw error;
  }
}

/**
 * Uses Supabase when both env vars are set, otherwise this device only. If
 * the remote fails at runtime, falls back to local so the game never breaks.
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

  async top(trackId: string, limit = 10): Promise<ScoreEntry[]> {
    if (this.remote && !this.failed) {
      try {
        return await this.remote.top(trackId, limit);
      } catch (e) {
        console.warn('Leaderboard unavailable, using this device', e);
        this.failed = true;
      }
    }
    return this.local.top(trackId, limit);
  }

  async submit(trackId: string, entry: Omit<ScoreEntry, 'createdAt'>): Promise<void> {
    await this.local.submit(trackId, entry);
    if (this.remote && !this.failed) {
      try {
        await this.remote.submit(trackId, entry);
      } catch (e) {
        console.warn('Could not submit to global leaderboard', e);
        this.failed = true;
      }
    }
  }
}

export function createLeaderboard(): FallbackLeaderboard {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return new FallbackLeaderboard(url && key ? new SupabaseLeaderboard(url, key) : null);
}
