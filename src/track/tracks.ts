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

export interface TrackDef {
  id: string;
  name: string;
  /** control points [x, z] of a closed Catmull-Rom loop, in metres */
  points: [number, number][];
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
  palette: {
    grass: number;
    road: number;
    sky: number;
    horizon: number;
  };
}

export const MEADOW_LOOP: TrackDef = {
  id: 'meadow-loop',
  name: 'Meadow Loop',
  points: [
    [-40, -95], [60, -95], [130, -82], [165, -30], [150, 25], [110, 50], [95, 92],
    [122, 132], [104, 172], [45, 185], [-15, 168], [-60, 135], [-115, 152], [-165, 122],
    [-180, 58], [-156, -5], [-122, -82],
  ],
  // Wide and forgiving; the layout is scaled up so corners stay open enough
  // for the barriers at this width (see the min-radius test).
  scale: 1.25,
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

export const TRACKS: TrackDef[] = [MEADOW_LOOP];
