/**
 * Score rules for daily tracks (docs/daily-track-plan.md). Their fingerprint
 * can't live in the generated trackRules.ts, so it's computed here, from the
 * date, once per track and process: the server rebuilds the track itself and
 * never trusts the client's. Only dates from launch to today (UTC) are open.
 */
import { rulesetId } from '../sim/ruleset.js';
import { dailyDef, isOpenDaily } from '../track/daily.js';
import { TrackPath } from '../track/trackPath.js';
import { TRACKS, type TrackDef } from '../track/tracks.js';
import { minLapMsFor } from './computeTrackRules.js';
import type { TrackRule } from './scoreRules.js';
import { TRACK_RULES } from './trackRules.js';

const cache = new Map<string, TrackRule>();

/** A daily's rule, or undefined if the id isn't an open daily (ahead of today, before launch, not a date). */
export function dailyRule(trackId: string, now = Date.now()): TrackRule | undefined {
  if (!isOpenDaily(trackId, now)) return undefined;
  let rule = cache.get(trackId);
  if (!rule) {
    const def = dailyDef(trackId)!;
    // no bots on a daily: `ai` never matches a bot row
    rule = { laps: def.laps, minLapMs: minLapMsFor(new TrackPath(def).length), ruleset: rulesetId(def), ai: 'none' };
    cache.set(trackId, rule);
  }
  return rule;
}

/** The track rules a request about this track is checked against: the fixed tracks', plus this daily's. */
export function rulesWith(trackId: string, now = Date.now()): Record<string, TrackRule> {
  const rule = dailyRule(trackId, now);
  return rule ? { ...TRACK_RULES, [trackId]: rule } : TRACK_RULES;
}

/** A fixed track or a (real) daily, by id. */
export function trackDefOf(trackId: string): TrackDef | undefined {
  return TRACKS.find((t) => t.id === trackId) ?? dailyDef(trackId);
}
