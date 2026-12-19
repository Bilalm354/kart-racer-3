import type { WallSegment } from './walls.js';
/**
 * Tracks are plain data, so new ones can be added (or loaded from a server
 * later) without touching the code that builds them.
 */
export interface BoostPadDef {
  /** position along the lap, 0..1 */
  at: number;
  /** metres from the centerline, positive = right */
  lateral: number;
}

/**
 * One piece of a track drawn like a turtle: a straight, or an arc that turns
 * `turn` degrees (positive = left) at radius `r` metres. Pieces make it easy
 * to say "a 180 degree hairpin of radius 17 m" exactly.
 */
export type TrackPiece = { straight: number } | { turn: number; r: number };

export interface TrackDef {
  id: string;
  name: string;
  /** control points [x, z] of a closed Catmull-Rom loop, in metres */
  points?: [number, number][];
  /** or: pieces laid end to end from the origin, heading +Z; must close the loop */
  layout?: TrackPiece[];
  /** multiplies the control points, to resize a layout without redrawing it */
  scale?: number;
  /** road width in metres */
  width: number;
  /** grass run-off between the road edge and the barrier, in metres */
  verge: number;
  laps: number;
  boostPads: BoostPadDef[];
  /** groups of boost boxes per lap (default ITEM_RULES.groups); the Scrapyard wants far more */
  boxGroups?: number;
  /** where the start line sits, 0..1 along the loop */
  startAt: number;
  /** scenery set to build around the track */
  theme?: TrackTheme;
  /** no barrier on the inside of the loop: an open plaza in the middle (the Paddock) */
  openInfield?: boolean;
  /** more barriers, beyond the ones along the road (the Paddock's planters) */
  extraWalls?: WallSegment[];
  /**
   * Narrow bits of road between extra walls (the Scrapyard's pinch points):
   * from / to in metres along the lap, and how far either side of the
   * centreline a driver may aim there, and the speed (m/s) it lifts to
   * through one. The autopilot keeps inside them.
   */
  lanes?: { from: number; to: number; half: number; speed?: number }[];
  /** look-only extras for the theme's scenery */
  scenery?: {
    /** stone arches over the road between these two points of the lap, 0..1 (jungle) */
    arches?: [number, number];
  };
  palette: {
    grass: number;
    road: number;
    sky: number;
    horizon: number;
    /** optional lighting/effects overrides for a theme */
    skyLight?: number;
    groundLight?: number;
    ambient?: number;
    sun?: number;
    sunIntensity?: number;
    dust?: number;
  };
}

/** Scenery + music sets. Beach, volcano and autumn are only used by daily tracks (from 18 Dec 2026). */
export type TrackTheme = 'meadow' | 'canyon' | 'jungle' | 'alpine' | 'beach' | 'volcano' | 'autumn' | 'paddock' | 'scrapyard';

const MEADOW_LOOP: TrackDef = {
  id: 'meadow-loop',
  name: 'Meadow Loop',
  // A long start straight, a fast sweeper, two hairpins and an S-bend.
  layout: [
    { straight: 260 },
    { turn: 90, r: 60 },
    { straight: 60 },
    { turn: 180, r: 17 }, // hairpin 1
    { straight: 20 },
    { turn: -90, r: 30 },
    { straight: 60 },
    { turn: -60, r: 70 }, // S-bend
    { turn: 60, r: 70 },
    { straight: 40.76 },
    { turn: -90, r: 40 },
    { straight: 30 },
    { turn: 180, r: 17 }, // hairpin 2
    { straight: 170 },
    { turn: 90, r: 40 },
  ],
  width: 20,
  verge: 4,
  laps: 3,
  startAt: 0.02,
  boostPads: [
    { at: 0.1, lateral: -4 },
    { at: 0.47, lateral: 4 },
    { at: 0.8, lateral: 0 },
  ],
  palette: {
    grass: 0x7cc456,
    road: 0x4a4d57,
    sky: 0x5fb4ff,
    horizon: 0xd8f1ff,
  },
};

const DUNE_CANYON: TrackDef = {
  id: 'dune-canyon',
  name: 'Dune Canyon',
  // Sunset desert: a chicane, a pair of switchback hairpins and a long run home.
  layout: [
    { straight: 220 },
    { turn: 90, r: 40 },
    { straight: 60 },
    { turn: -30, r: 40 }, // chicane
    { turn: 30, r: 40 },
    { straight: 40 },
    { turn: 180, r: 18 }, // switchback 1
    { straight: 70 },
    { turn: -180, r: 18 }, // switchback 2
    { straight: 70 },
    { turn: 90, r: 30 },
    { straight: 158.72 },
    { turn: 90, r: 50 },
    { straight: 120 },
    { turn: 90, r: 40 },
  ],
  width: 20,
  verge: 4,
  laps: 3,
  startAt: 0.02,
  boostPads: [
    { at: 0.12, lateral: 3 },
    { at: 0.62, lateral: -3 },
    { at: 0.86, lateral: 0 },
  ],
  palette: {
    grass: 0xe0b36c,
    road: 0x5a4c48,
    sky: 0x6a8fd8,
    horizon: 0xffc58a,
    skyLight: 0xffe2b8,
    groundLight: 0xb07a45,
    ambient: 1.7,
    sun: 0xffc58a,
    sunIntensity: 2.8,
    dust: 0xd9a35f,
  },
  theme: 'canyon',
};

const JUNGLE_RUINS: TrackDef = {
  id: 'jungle-ruins',
  name: 'Jungle Ruins',
  // The small one: a street-circuit lap through temple ruins, after Monaco.
  layout: [
    { straight: 72.78 },
    { turn: -90, r: 42 }, // Sainte Devote
    { straight: 20 },
    { turn: 40, r: 50 }, // Massenet
    { turn: -40, r: 40 }, // Casino
    { straight: 8 },
    { turn: -90, r: 42 }, // Mirabeau
    { straight: 25 },
    { turn: 180, r: 16 }, // Loews hairpin
    { straight: 15 },
    { turn: -60, r: 48 }, // Mirabeau Bas
    { straight: 10 },
    { turn: -90, r: 42 }, // Portier
    { turn: -30, r: 110 }, // the tunnel curve
    { straight: 15 },
    { turn: 25, r: 36 }, // Nouvelle chicane
    { turn: -25, r: 36 },
    { straight: 10 },
    { turn: -90, r: 46 }, // Tabac
    { straight: 160.49 },
    { turn: 25, r: 36 }, // Swimming Pool, in
    { turn: -25, r: 36 },
    { straight: 10 },
    { turn: -25, r: 36 }, // Swimming Pool, out
    { turn: 25, r: 36 },
    { straight: 10 },
    { turn: -60, r: 16 }, // Rascasse
    { straight: 12 },
    { turn: -30, r: 46 }, // Anthony Noghes
  ],
  width: 20,
  verge: 4,
  laps: 3,
  startAt: 0.02,
  boostPads: [
    { at: 0.05, lateral: 0 },
    { at: 0.74, lateral: 3 },
    { at: 0.82, lateral: -3 },
  ],
  palette: {
    grass: 0x3f8f3a,
    road: 0x57524c,
    sky: 0x5cc0c8,
    horizon: 0xd6f0c0,
    skyLight: 0xeaffd8,
    groundLight: 0x2f6a2a,
    ambient: 1.8,
    sun: 0xfff0c4,
    sunIntensity: 2.5,
    dust: 0x7a5a36,
  },
  theme: 'jungle',
  scenery: { arches: [0.52, 0.575] },
};

const ALPINE_PASS: TrackDef = {
  id: 'alpine-pass',
  name: 'Alpine Pass',
  // The big one: famous corners from around the world, on a snowy mountain.
  layout: [
    { straight: 331.44 },
    { turn: -60, r: 40 }, // turn 1
    { straight: 30 },
    { turn: 150, r: 17 }, // hairpin 1
    { straight: 150 },
    { turn: -45, r: 27 }, // Suzuka's S-curves
    { turn: 60, r: 27 },
    { turn: -60, r: 27 },
    { turn: 45, r: 27 },
    { straight: 150 },
    { turn: -60, r: 30 }, // Degner
    { straight: 30 },
    { turn: 150, r: 17 }, // hairpin 2
    { straight: 150 },
    { turn: 35, r: 40 }, // Maggotts, Becketts, Chapel
    { turn: -55, r: 32 },
    { turn: 55, r: 32 },
    { turn: -35, r: 40 },
    { straight: 90 },
    { turn: 30, r: 32 }, // Istanbul's Turn 8: three apexes
    { straight: 18 },
    { turn: 30, r: 32 },
    { straight: 18 },
    { turn: 30, r: 32 },
    { straight: 228.8 },
    { turn: -90, r: 34 },
    { straight: 40 },
    { turn: 180, r: 42 }, // Parabolica
  ],
  width: 20,
  verge: 4,
  laps: 3,
  startAt: 0.02,
  boostPads: [
    { at: 0.08, lateral: -4 },
    { at: 0.28, lateral: 3 },
    { at: 0.55, lateral: -3 },
    { at: 0.8, lateral: 0 },
  ],
  palette: {
    grass: 0xe8eef6,
    road: 0x4b5260,
    sky: 0x4f8fe0,
    horizon: 0xdcecff,
    skyLight: 0xeaf4ff,
    groundLight: 0x9fb2cc,
    ambient: 1.5,
    sun: 0xfff4e6,
    sunIntensity: 2.1,
    dust: 0xf4f8ff,
  },
  theme: 'alpine',
};

export const TRACKS: TrackDef[] = [MEADOW_LOOP, DUNE_CANYON, JUNGLE_RUINS, ALPINE_PASS];
