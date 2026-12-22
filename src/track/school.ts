import type { TrackDef, TrackPiece } from './tracks.js';

/**
 * The driving school's track (docs/rivals-school-plan.md, B): one short loop
 * where each part is a drill: a wide bend, a hairpin, a long tight bend with a
 * run-out, four S-bends and a long straight. The Final is the whole lap.
 *
 * Not a race track: it isn't in TRACKS, so it has no boards and no ruleset.
 * Nothing driven here is posted.
 */
const LAYOUT: TrackPiece[] = [
  { straight: 100 },
  { turn: 115, r: 36 }, // the wide bend
  { straight: 50 },
  { turn: -170, r: 18 }, // the hairpin
  { straight: 45 },
  { turn: 165, r: 20 }, // the long tight one
  { straight: 125 },
  // S-bends: tight and long enough that nobody can straighten them out and skip
  // the drifts (at 70 degrees and 29 m, not drifting was as fast)
  { turn: 100, r: 22 },
  { straight: 16 },
  { turn: -100, r: 22 },
  { straight: 16 },
  { turn: 100, r: 22 },
  { straight: 16 },
  { turn: -100, r: 22 },
  { straight: 60 },
  { turn: 160, r: 36 },
  { straight: 239.8 }, // the long straight
  { turn: 90, r: 62.79 },
  { straight: 26.65 },
];

/** From / to of each piece of the layout, metres from its first point. */
const SPANS: [number, number][] = [];
let at = 0;
for (const p of LAYOUT) {
  const len = 'straight' in p ? p.straight : (Math.abs(p.turn) * Math.PI * p.r) / 180;
  SPANS.push([at, at + len]);
  at += len;
}

/** Where the parts are, in metres along the lap. */
export const SCHOOL_PARTS = {
  wide: SPANS[1]!,
  hairpin: SPANS[3]!,
  tight: SPANS[5]!,
  esses: [SPANS[7]!, SPANS[9]!, SPANS[11]!, SPANS[13]!],
  sweep: SPANS[15]!,
  straight: SPANS[16]!,
} as const;

export const SCHOOL: TrackDef = {
  id: 'school',
  name: 'Driving school',
  layout: LAYOUT,
  width: 20,
  verge: 4,
  laps: 1,
  startAt: 0.02,
  boostPads: [],
  palette: {
    grass: 0x7cc456,
    road: 0x4a4d57,
    sky: 0x5fb4ff,
    horizon: 0xd8f1ff,
  },
};
