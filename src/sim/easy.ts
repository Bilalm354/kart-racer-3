/**
 * Easy races: a slower race for people who don't play kart racers. Every kart
 * runs at a lower top speed, so grip steering alone makes every corner on
 * every track; barriers are softer; and the player's steering gets a quiet
 * nudge away from a barrier it is about to hit. Never shown as an "assist".
 *
 * Pure and deterministic like the rest of the sim: replays of Easy races
 * re-simulate exactly, nudge included.
 */
import type { TrackPath, Projection } from '../track/trackPath.js';
import { autopilot } from './autopilot.js';
import { forwardSpeed, type KartInput, type KartState } from './kartPhysics.js';

export const EASY_RULES = {
  /** top speed of every kart, as a share of a normal race's */
  speed: 0.8,
  /** seconds ahead the nudge looks for a barrier */
  lookAhead: 0.7,
  /** metres inside the road edge where the nudge starts... */
  nudgeMargin: 2,
  /** ...and over how many metres beyond that it reaches full strength */
  nudgeRamp: 3,
  /** most the nudge moves the stick (0..2); a full opposite steer still wins */
  nudgeMax: 0.55,
  /** a barrier hit keeps this share of the kart's speed, turned along the wall */
  wallKeep: 0.85,
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The player's steering with Easy's nudge: when the kart's path is about to
 * leave the road, the stick is moved toward what the autopilot would do, by
 * at most `nudgeMax`. Otherwise the input is untouched.
 */
export function easySteer(path: TrackPath, kart: KartState, proj: Projection, input: KartInput): KartInput {
  const v = forwardSpeed(kart);
  if (v < 5) return input;
  const t = EASY_RULES.lookAhead;
  const ahead = path.project(kart.x + kart.vx * t, kart.z + kart.vz * t, proj.index);
  const edge = path.def.width / 2 - EASY_RULES.nudgeMargin;
  const danger = clamp((Math.abs(ahead.lateral) - edge) / EASY_RULES.nudgeRamp, 0, 1);
  if (danger === 0) return input;
  const want = autopilot(kart, path, proj.s, { drift: false, cornerCut: 0.6 }).steer;
  // only ever steer away from the barrier the kart is heading for
  const away = ahead.lateral > 0 ? -1 : 1; // + lateral = right of centre; steer left (-1) to go back
  const push = clamp(want - input.steer, -EASY_RULES.nudgeMax * danger, EASY_RULES.nudgeMax * danger);
  if (push * away <= 0) return input;
  return { ...input, steer: clamp(input.steer + push, -1, 1) };
}

