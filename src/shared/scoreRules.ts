/**
 * Rules for a leaderboard entry, shared by the game and the /api/scores
 * function so both sides agree on what's valid. Imports nothing at runtime
 * except the generated track table, so the serverless function stays tiny.
 * (Relative imports here use .js so Node can load them as ES modules.)
 */
import { LIVE_LAPS, LIVE_PLAYERS, MIN_LIVE_PLAYERS } from './liveProtocol.js';
import { RAMPAGE_RULES, TRACK_RULES } from './trackRules.js';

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

const NAME_MAX = 16;
export const MAX_TOTAL_MS = 30 * 60 * 1000;
export const MAX_REPLAY_BYTES = 120_000;

/** Letters (any script), digits, spaces and a little punctuation. */
export function cleanName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

/** Where a run was set: a Time Trial, a race against the bots, an online race, or a Rampage (its own boards, by points). */
export type ScoreMode = 'tt' | 'bots' | 'online' | 'rampage';
/** the modes that post a 3-lap time */
export const SCORE_MODES: readonly ScoreMode[] = ['tt', 'bots', 'online'];
export const BOT_LEVELS = ['easy', 'medium', 'hard', 'expert'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

/** Laps in a race of this mode on a track with this rule. */
function lapsFor(mode: ScoreMode, rule: TrackRule): number {
  return mode === 'online' ? LIVE_LAPS : rule.laps;
}

export interface ScoreSubmission {
  /** default 'tt' (older games only ever sent time trials) */
  mode: ScoreMode;
  /** bots: the difficulty raced */
  difficulty?: BotLevel;
  /** online: this player's place on the grid (0-based) */
  slot?: number;
  /** online: karts on the grid (2 to LIVE_PLAYERS) */
  gridSize?: number;
  trackId: string;
  ruleset: string;
  name: string;
  totalMs: number;
  lapTimes: number[];
  /** optional input replay (sim/replay.ts), kept so a time can be re-simulated later */
  replay?: unknown;
  /** the made-up "Racer 1234" this device posted under before it was named: its rows here take the new name */
  was?: string;
  /** a Rampage: the points scored (the board ranks these, highest first) */
  score?: number;
}

/** The made-up name an unnamed device posts under (BoardFlow.boardName). */
export const AUTO_NAME = /^Racer \d{4}$/;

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
  // older games sent no size: their online races were 2-kart
  const gridSize = (b.gridSize ?? 2) as number;
  if (mode === 'online') {
    if (!Number.isInteger(gridSize) || gridSize < MIN_LIVE_PLAYERS || gridSize > LIVE_PLAYERS) return { ok: false, error: 'Unknown grid' };
    if (!Number.isInteger(slot) || (slot as number) < 0 || (slot as number) >= gridSize) return { ok: false, error: 'Unknown grid seat' };
  }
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
      ...(mode === 'online' ? { slot, gridSize } : {}),
      trackId: b.trackId as string,
      ruleset: rule.ruleset,
      name,
      totalMs: total,
      lapTimes,
      bestLapMs: Math.min(...lapTimes),
      replay: b.replay,
      // only a made-up name can be taken over, and never by itself
      ...(typeof b.was === 'string' && AUTO_NAME.test(b.was) && b.was.toLowerCase() !== name.toLowerCase() ? { was: b.was } : {}),
    },
  };
}

/** The Time Trial "All tracks" board: every track back to back, one total. */
export const ALL_TRACKS = 'all-tracks';

/** Its ruleset: every track's, in order, so any change to any track starts a fresh board. */
export function allTracksRuleset(rules: Record<string, TrackRule> = TRACK_RULES): string {
  return Object.values(rules).map((r) => r.ruleset).join('-');
}

/** The ruleset a board is filed under (a track's, or All tracks'), or undefined for an unknown board. */
export function boardRuleset(trackId: string, rules: Record<string, TrackRule> = TRACK_RULES): string | undefined {
  if (trackId === ALL_TRACKS) return allTracksRuleset(rules);
  const rampage = rampageTrack(trackId);
  if (rampage) return RAMPAGE_RULES[rampage]!.ruleset;
  return Object.hasOwn(rules, trackId) ? rules[trackId]!.ruleset : undefined;
}

export interface SeriesRun {
  trackId: string;
  lapTimes: number[];
  replay: unknown;
}

/**
 * An All tracks entry: one run per track, in order, each a normal Time Trial
 * submission. Stored as one row: lap_ms = each track's total, replay = the runs.
 */
export function validateSeries(body: unknown, rules: Record<string, TrackRule> = TRACK_RULES): Validation & { runs?: SeriesRun[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Expected a JSON object' };
  const b = body as Record<string, unknown>;
  if (b.ruleset !== allTracksRuleset(rules)) return { ok: false, error: 'The game was updated since this race. Reload to set a new time' };
  const ids = Object.keys(rules);
  if (!Array.isArray(b.runs) || b.runs.length !== ids.length) return { ok: false, error: 'An All tracks time needs a run on every track' };
  const runs: SeriesRun[] = [];
  const totals: number[] = [];
  for (let i = 0; i < ids.length; i++) {
    const r = b.runs[i] as Record<string, unknown> | null;
    if (!r || r.trackId !== ids[i]) return { ok: false, error: 'Runs are not in track order' };
    const lapTimes = r.lapTimes as number[];
    const one = validateSubmission({
      trackId: r.trackId, ruleset: rules[ids[i]!]!.ruleset, name: b.name, lapTimes,
      totalMs: Array.isArray(lapTimes) ? lapTimes.reduce((a, l) => a + l, 0) : NaN, replay: r.replay,
    }, rules);
    if (!one.ok) return one;
    if (one.value.replay === undefined) return { ok: false, error: 'A replay is required' };
    runs.push({ trackId: one.value.trackId, lapTimes: one.value.lapTimes, replay: one.value.replay });
    totals.push(one.value.totalMs);
  }
  const total = totals.reduce((a, t) => a + t, 0);
  if (b.totalMs !== total || total > MAX_TOTAL_MS) return { ok: false, error: 'Total time is not plausible' };
  return {
    ok: true,
    runs,
    value: { mode: 'tt', trackId: ALL_TRACKS, ruleset: allTracksRuleset(rules), name: cleanName(String(b.name)), totalMs: total, lapTimes: totals, bestLapMs: Math.min(...totals), replay: runs },
  };
}

/** A Rampage board's id: `rampage:scrapyard`. Ranked by points, apart from the time boards. */
export const rampageBoard = (trackId = 'scrapyard'): string => `rampage:${trackId}`;
/** The track a Rampage board is on, or undefined if `boardId` isn't one. */
export function rampageTrack(boardId: string, rules: Record<string, { ruleset: string }> = RAMPAGE_RULES): string | undefined {
  const t = boardId.startsWith('rampage:') ? boardId.slice('rampage:'.length) : '';
  return t && Object.hasOwn(rules, t) ? t : undefined;
}
/** Points in one run can't go past this */
export const MAX_RAMPAGE_SCORE = 999;
/**
 * A Rampage row's time columns: a fixed stand-in, so the scores table's checks
 * hold (runs last as long as their takedowns buy); the board orders by `score`.
 */
export const RAMPAGE_RUN_MS = 90_000;

/** A Rampage post: `mode: 'rampage'`, the board id, its ruleset, name, `score` and the replay (required). */
export function validateRampage(body: unknown, rules: Record<string, { ruleset: string }> = RAMPAGE_RULES): Validation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Expected a JSON object' };
  const b = body as Record<string, unknown>;
  const track = typeof b.trackId === 'string' ? rampageTrack(b.trackId, rules) : undefined;
  if (!track) return { ok: false, error: 'Unknown track' };
  const ruleset = rules[track]!.ruleset;
  if (b.ruleset !== ruleset) return { ok: false, error: 'The game was updated since this run. Reload to set a new score' };
  if (typeof b.name !== 'string') return { ok: false, error: 'Name is required' };
  const name = cleanName(b.name);
  if (!name || name !== b.name.trim().replace(/\s+/g, ' ')) return { ok: false, error: `Names are 1-${NAME_MAX} letters, numbers, spaces, _ . -` };
  const score = b.score;
  if (!Number.isInteger(score) || (score as number) < 1 || (score as number) > MAX_RAMPAGE_SCORE) return { ok: false, error: 'Score is not plausible' };
  const r = b.replay as Record<string, unknown> | null | undefined;
  if (r === undefined) return { ok: false, error: 'A replay is required' };
  if (!r || typeof r !== 'object' || r.track !== track || r.ruleset !== ruleset || !Array.isArray(r.runs)) return { ok: false, error: 'Replay does not match' };
  if (JSON.stringify(r).length > MAX_REPLAY_BYTES) return { ok: false, error: 'Replay too large' };
  return {
    ok: true,
    value: {
      mode: 'rampage',
      trackId: b.trackId as string,
      ruleset,
      name,
      score: score as number,
      totalMs: RAMPAGE_RUN_MS,
      lapTimes: [RAMPAGE_RUN_MS],
      bestLapMs: RAMPAGE_RUN_MS,
      replay: r,
      ...(typeof b.was === 'string' && AUTO_NAME.test(b.was) && b.was.toLowerCase() !== name.toLowerCase() ? { was: b.was } : {}),
    },
  };
}
