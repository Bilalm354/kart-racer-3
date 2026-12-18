import { TUNING } from '../sim/kartPhysics.js';
import { aiRulesetId, rampageRulesetId, rulesetId } from '../sim/ruleset.js';
import { SCRAPYARD } from '../track/scrapyard.js';
import { TrackPath } from '../track/trackPath.js';
import { TRACKS } from '../track/tracks.js';
import type { TrackRule } from './scoreRules.js';

/**
 * The fastest a lap could possibly be: the whole lap at full boost speed,
 * which nobody can hold. Anything quicker isn't a real time. 10% slack covers
 * the first lap starting a little past the line.
 */
export function minLapMsFor(length: number): number {
  return Math.floor(((length / (TUNING.maxSpeed * TUNING.boostSpeedFactor)) * 1000 * 0.9) / 100) * 100;
}

export function computeTrackRules(): Record<string, TrackRule> {
  const out: Record<string, TrackRule> = {};
  for (const def of TRACKS) {
    const minLapMs = minLapMsFor(new TrackPath(def).length);
    out[def.id] = { laps: def.laps, minLapMs, ruleset: rulesetId(def), ai: aiRulesetId(def) };
  }
  return out;
}

/** Rampage's boards: one per track it's played on (the Scrapyard), ranked by score. */
export interface RampageRule {
  ruleset: string;
}

export function computeRampageRules(): Record<string, RampageRule> {
  return { [SCRAPYARD.id]: { ruleset: rampageRulesetId(SCRAPYARD) } };
}
