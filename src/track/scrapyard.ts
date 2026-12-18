import { atan2, hypot } from '../core/detMath.js';
import { TrackPath } from './trackPath.js';
import type { TrackDef, TrackPiece } from './tracks.js';
import type { WallSegment } from './walls.js';

/**
 * Scrapyard: Rampage's own track (docs/rampage-plan.md). A ~1090 m loop with
 * walls everywhere you'd want to shove someone: three pinch points where tyre
 * walls narrow the road to 12 m, long wall-lined sweepers and one hairpin, and no
 * straight over 120 m.
 *
 * Not a race track: it isn't in TRACKS, so it has no 3-lap board. Rampage
 * files its scores under its own ruleset (sim/ruleset.ts rampageRuleset).
 * Pure, like the other track modules: the API rebuilds it to verify a run.
 */

const LAYOUT: TrackPiece[] = [
  { straight: 80 }, // start straight, pinch C
  { turn: 90, r: 80 }, // wall sweeper
  { straight: 118 }, // pinch A
  { turn: 90, r: 75 }, // wall sweeper
  { straight: 100 }, // pinch B
  { turn: 90, r: 40 }, // the U round the hairpin
  { straight: 10 },
  { turn: 90, r: 40 },
  { straight: 72 },
  { turn: -180, r: 18 }, // the hairpin
  { straight: 72 },
  { turn: 90, r: 50 },
  { straight: 32 },
  { turn: 90, r: 65 }, // wall sweeper onto the start straight
];

/** Pinch points: where along the lap (0..1 of the length, the middle of the narrow bit) */
export const PINCH = {
  /** half the gap between the tyre walls' faces, metres (the road is 20 m wide) */
  half: 6,
  /** length of the narrow bit, metres */
  length: 40,
  /** length of the funnel in and out, metres */
  taper: 12,
  /** CPU karts lift to this through a pinch (m/s), so they bunch up there */
  speed: 24,
} as const;

const BASE: TrackDef = {
  id: 'scrapyard',
  name: 'Scrapyard',
  layout: LAYOUT,
  width: 20,
  verge: 3,
  laps: 1,
  startAt: 0.01,
  boostPads: [],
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

/** The pinches: a straight piece (index into LAYOUT) and where on it the narrow bit is centred, metres in. */
const PINCHES: [number, number][] = [[2, 59], [4, 50], [0, 46]];

/** Distance along the lap where each pinch's narrow bit is centred. */
function pinchCentres(path: TrackPath): number[] {
  // walk the pieces' lengths; TrackPath's length is the spline's, a hair different, so scale
  const lens = LAYOUT.map((p) => ('straight' in p ? p.straight : (Math.abs(p.turn) * Math.PI * p.r) / 180));
  const total = lens.reduce((a, b) => a + b, 0);
  return PINCHES.map(([i, at]) => {
    const before = lens.slice(0, i).reduce((a, b) => a + b, 0);
    return ((before + at) / total) * path.length;
  });
}

/** A tyre wall either side of the road at each pinch: a funnel in, the narrow bit, a funnel out. */
function pinchWalls(path: TrackPath): WallSegment[] {
  const out: WallSegment[] = [];
  const edge = BASE.width / 2 + 0.2;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const seg = (a: { x: number; z: number }, b: { x: number; z: number }) => {
    out.push({ x: r((a.x + b.x) / 2), z: r((a.z + b.z) / 2), yaw: r(atan2(b.x - a.x, b.z - a.z)), length: r(hypot(b.x - a.x, b.z - a.z)) });
  };
  for (const c of pinchCentres(path)) {
    for (const side of [-1, 1]) {
      // wall centreline sits half a wall's thickness outside the face
      const inner = PINCH.half + 0.5;
      const at = (s: number, lat: number) => {
        const f = path.frameAt(s);
        return { x: f.x + f.rx * lat * side, z: f.z + f.rz * lat * side };
      };
      const s0 = c - PINCH.length / 2;
      const s1 = c + PINCH.length / 2;
      seg(at(s0 - PINCH.taper, edge), at(s0, inner));
      const pieces = 4;
      for (let i = 0; i < pieces; i++) seg(at(s0 + (i * PINCH.length) / pieces, inner), at(s0 + ((i + 1) * PINCH.length) / pieces, inner));
      seg(at(s1, inner), at(s1 + PINCH.taper, edge));
    }
  }
  return out;
}

function build(): TrackDef {
  const path = new TrackPath(BASE);
  // drivers aim within this of the centreline from before the funnel in to after the funnel out
  const reach = PINCH.length / 2 + PINCH.taper;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const lanes = pinchCentres(path).map((c) => ({ from: r(path.wrap(c - reach - 6)), to: r(path.wrap(c + reach)), half: PINCH.half - 2.5, speed: PINCH.speed }));
  return { ...BASE, extraWalls: pinchWalls(path), lanes };
}

export const SCRAPYARD: TrackDef = build();

/** Where the pinch points are, metres along the lap (scenery and tests). */
export function scrapyardPinches(path: TrackPath): number[] {
  return pinchCentres(path);
}
