import type { TrackDef } from './tracks.js';

/**
 * A small loop for practice laps while waiting in an online lobby
 * (docs/garage-lobby-plan.md, phase 3): a rounded rectangle, two straights and
 * four tight corners, boost boxes on, no timing. Not a race track: it isn't in
 * TRACKS, so it has no boards, no ruleset and isn't held to the race-track
 * tests (no hairpin pair or long straight, by design).
 */
export const PADDOCK: TrackDef = {
  id: 'paddock',
  name: 'Paddock',
  layout: [
    { straight: 76 },
    { turn: 90, r: 16 },
    { straight: 32 },
    { turn: 90, r: 16 },
    { straight: 76 },
    { turn: 90, r: 16 },
    { straight: 32 },
    { turn: 90, r: 16 },
  ],
  width: 18,
  verge: 4,
  laps: 1,
  startAt: 0.05,
  boostPads: [{ at: 0.55, lateral: 0 }],
  theme: 'meadow',
  palette: {
    grass: 0x86c95e,
    road: 0x50535e,
    sky: 0x6cbcff,
    horizon: 0xe2f4ff,
  },
};
