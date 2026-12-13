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
  /** where the start line sits, 0..1 along the loop */
  startAt: number;
  /** scenery set to build around the track */
  theme?: 'meadow' | 'canyon';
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

export const MEADOW_LOOP: TrackDef = {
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

export const DUNE_CANYON: TrackDef = {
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

export const TRACKS: TrackDef[] = [MEADOW_LOOP, DUNE_CANYON];
