/**
 * Rules for a leaderboard entry, shared by the game and the /api/scores
 * function so both sides agree on what's valid. Imports nothing at runtime
 * except the generated track table, so the serverless function stays tiny.
 * (Relative imports here use .js so Node can load them as ES modules.)
 */
import { TRACK_RULES } from './trackRules.js';

export interface TrackRule {
  laps: number;
  /** no lap on this track can be quicker than this */
  minLapMs: number;
  /**
   * fingerprint of the rules times are set under (src/sim/ruleset.ts):
   * only scores with the current one are listed or accepted
   */
  ruleset: string;
}

export const NAME_MAX = 16;
export const MAX_TOTAL_MS = 30 * 60 * 1000;
export const MAX_REPLAY_BYTES = 120_000;

/** Letters (any script), digits, spaces and a little punctuation. */
export function cleanName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

export interface ScoreSubmission {
  trackId: string;
  ruleset: string;
  name: string;
  totalMs: number;
  lapTimes: number[];
  /** optional input replay (sim/replay.ts), kept so a time can be re-simulated later */
  replay?: unknown;
}

export type Validation =
  | { ok: true; value: ScoreSubmission & { bestLapMs: number } }
  | { ok: false; error: string };

export function validateSubmission(body: unknown, rules: Record<string, TrackRule> = TRACK_RULES): Validation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Expected a JSON object' };
  const b = body as Record<string, unknown>;
  const rule = typeof b.trackId === 'string' && Object.hasOwn(rules, b.trackId) ? rules[b.trackId] : undefined;
  if (!rule) return { ok: false, error: 'Unknown track' };
  if (b.ruleset !== rule.ruleset) return { ok: false, error: 'The game was updated since this race. Reload to set a new time' };
  if (typeof b.name !== 'string') return { ok: false, error: 'Name is required' };
  const name = cleanName(b.name);
  if (!name || name !== b.name.trim().replace(/\s+/g, ' ')) {
    return { ok: false, error: `Names are 1-${NAME_MAX} letters, numbers, spaces, _ . -` };
  }
  const laps = b.lapTimes;
  if (
    !Array.isArray(laps) ||
    laps.length !== rule.laps ||
    !laps.every((l) => Number.isInteger(l) && l >= rule.minLapMs && l <= MAX_TOTAL_MS)
  ) {
    return { ok: false, error: 'Lap times are not plausible' };
  }
  const lapTimes = laps as number[];
  const total = lapTimes.reduce((a, l) => a + l, 0);
  if (b.totalMs !== total || total > MAX_TOTAL_MS) return { ok: false, error: 'Total time is not plausible' };
  if (b.replay !== undefined) {
    const r = b.replay as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || r.track !== b.trackId || r.ruleset !== rule.ruleset || !Array.isArray(r.runs)) {
      return { ok: false, error: 'Replay does not match' };
    }
    if (JSON.stringify(r).length > MAX_REPLAY_BYTES) return { ok: false, error: 'Replay too large' };
  }
  return {
    ok: true,
    value: { trackId: b.trackId as string, ruleset: rule.ruleset, name, totalMs: total, lapTimes, bestLapMs: Math.min(...lapTimes), replay: b.replay },
  };
}
