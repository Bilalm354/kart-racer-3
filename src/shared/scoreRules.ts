/**
 * Rules for a leaderboard entry, shared by the game and the /api/scores
 * function so both sides agree on what's valid. Imports nothing at runtime
 * except the generated track table, so the serverless function stays tiny.
 * (Relative imports here use .js so Node can load them as ES modules.)
 */
import { LIVE_LAPS } from './liveProtocol.js';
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
  /** fingerprint of the bots (sim/ruleset.ts aiRulesetId): bot-race laps also need this to match */
  ai: string;
}

export const NAME_MAX = 16;
export const MAX_TOTAL_MS = 30 * 60 * 1000;
export const MAX_REPLAY_BYTES = 120_000;

/** Letters (any script), digits, spaces and a little punctuation. */
export function cleanName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

/** Where a lap was set: a Time Trial, a race against the bots, or an online race. */
export type ScoreMode = 'tt' | 'bots' | 'online';
export const SCORE_MODES: readonly ScoreMode[] = ['tt', 'bots', 'online'];
export const BOT_LEVELS = ['easy', 'medium', 'hard'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

/** Laps in a race of this mode on a track with this rule. */
export function lapsFor(mode: ScoreMode, rule: TrackRule): number {
  return mode === 'online' ? LIVE_LAPS : rule.laps;
}

export interface ScoreSubmission {
  /** default 'tt' (older games only ever sent time trials) */
  mode: ScoreMode;
  /** bots: the difficulty raced */
  difficulty?: BotLevel;
  /** online: this player's grid seat, 0 or 1 */
  slot?: number;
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
  const mode = (b.mode ?? 'tt') as ScoreMode;
  if (!SCORE_MODES.includes(mode)) return { ok: false, error: 'Unknown mode' };
  const difficulty = b.difficulty as BotLevel | undefined;
  if (mode === 'bots' && !BOT_LEVELS.includes(difficulty as BotLevel)) return { ok: false, error: 'Unknown difficulty' };
  const slot = b.slot as number | undefined;
  if (mode === 'online' && slot !== 0 && slot !== 1) return { ok: false, error: 'Unknown grid seat' };
  const laps = b.lapTimes;
  if (
    !Array.isArray(laps) ||
    laps.length !== lapsFor(mode, rule) ||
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
    value: {
      mode,
      ...(mode === 'bots' ? { difficulty } : {}),
      ...(mode === 'online' ? { slot } : {}),
      trackId: b.trackId as string,
      ruleset: rule.ruleset,
      name,
      totalMs: total,
      lapTimes,
      bestLapMs: Math.min(...lapTimes),
      replay: b.replay,
    },
  };
}
