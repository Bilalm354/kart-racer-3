import type { TrackDef, TrackPiece } from './tracks.js';

/**
 * Scrapyard: Rampage's own track (docs/rampage-plan.md). A big, wide ~2440 m
 * loop of long straights and wide sweepers (radius 105 m and up, 30 m of road)
 * with tyre walls right at the road's edge: easy to drive flat out on a boost,
 * so the driving is all about hitting the CPU karts.
 *
 * Not a race track: it isn't in TRACKS, so it has no 3-lap board. Rampage
 * files its scores under its own ruleset (sim/ruleset.ts rampageRuleset).
 * Pure, like the other track modules: the API rebuilds it to verify a run.
 */

const LAYOUT: TrackPiece[] = [
  { straight: 325.42 }, // start straight
  { turn: 90, r: 120 },
  { straight: 106.56 },
  { turn: 50, r: 160 }, // a fast S
  { turn: -50, r: 160 },
  { straight: 140 },
  { turn: 90, r: 110 },
  { straight: 260 }, // back straight
  { turn: 110, r: 105 },
  { turn: -60, r: 150 },
  { straight: 120 },
  { turn: 80, r: 120 },
  { straight: 160 },
  { turn: 50, r: 180 }, // onto the start straight
];

export const SCRAPYARD: TrackDef = {
  id: 'scrapyard',
  name: 'Scrapyard',
  layout: LAYOUT,
  width: 30,
  // the tyre walls sit right at the road's edge: no rough ground in between
  verge: 0.6,
  laps: 1,
  startAt: 0.01,
  // a row of three pads across the road on every straight, and boost boxes every ~100 m:
  // Rampage is about speed, so boosts are everywhere
  boostPads: [
    { at: 0.06, lateral: -9 }, { at: 0.06, lateral: 0 }, { at: 0.06, lateral: 9 },
    { at: 0.23, lateral: -9 }, { at: 0.23, lateral: 0 }, { at: 0.23, lateral: 9 },
    { at: 0.39, lateral: -9 }, { at: 0.39, lateral: 0 }, { at: 0.39, lateral: 9 },
    { at: 0.53, lateral: -9 }, { at: 0.53, lateral: 0 }, { at: 0.53, lateral: 9 },
    { at: 0.77, lateral: -9 }, { at: 0.77, lateral: 0 }, { at: 0.77, lateral: 9 },
    { at: 0.9, lateral: -9 }, { at: 0.9, lateral: 0 }, { at: 0.9, lateral: 9 },
  ],
  boxGroups: 24,
  theme: 'scrapyard',
  palette: {
    grass: 0x8a7a63,
    road: 0x4d4a48,
    sky: 0x8a9bb0,
    horizon: 0xe6b98a,
    skyLight: 0xffe0c0,
    groundLight: 0x7a5a3e,
    ambient: 1.75,
    sun: 0xffc48a,
    sunIntensity: 2.6,
    dust: 0xb08a5e,
  },
};
