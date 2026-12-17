import type { TrackDef } from './tracks.js';
import type { WallSegment } from './walls.js';

/**
 * The Paddock: a big open playground for waiting in a live room or a free
 * drive from Settings (docs/paddock-plan.md). A wide ring road with a barrier
 * on the outside only, round an open tarmac plaza with ramps, a pond, a donut
 * pad, a skid-art pad, bowling pins, a loop and three mini games.
 *
 * Not a race track: it isn't in TRACKS, so it has no boards, no ruleset and
 * isn't held to the race-track tests. Nothing here is recorded, so the games
 * (paddock/games.ts) don't need to be bit-exact.
 *
 * The ring road's centreline is a rounded rectangle, x 0..228, z -32..126,
 * driven anticlockwise seen from above (every turn is left).
 */

/** Centre and half extents of the ring road's centreline, and its corner radius */
export const RING = { x: 114, z: 47, hx: 114, hz: 79, r: 32 };

export interface Rect {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

export interface Ramp {
  x: number;
  z: number;
  /** heading the ramp launches you along (yaw: 0 = +Z, PI/2 = +X) */
  yaw: number;
  /** one of the pair over the pond */
  gap?: boolean;
}

/** Ramp size: length along its heading, half its width, and the lip's height */
export const RAMP = { length: 8, halfWidth: 3.5, height: 1.4 };

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

/** Where everything on the plaza is. Plain data, read by the games, the walls and the scenery. */
export const PADDOCK_SPOTS = {
  pond: { x: 114, z: 47, hx: 13, hz: 9 } as Rect,
  ramps: [
    { x: 96, z: 47, yaw: EAST, gap: true },
    { x: 132, z: 47, yaw: WEST, gap: true },
    { x: 105, z: 4, yaw: EAST },
    { x: 176, z: 66, yaw: 0 },
  ] as Ramp[],
  donut: { x: 60, z: 66, r: 20 },
  skidArt: { x: 178, z: 92, hx: 26, hz: 16 } as Rect,
  /** heading +X along z: start gate, eight cones to weave, end gate */
  slalom: { z: 100, startX: 40, cones: [55, 65, 75, 85, 95, 105, 115, 125], endX: 140 },
  driftZone: { x: 52, z: 5, hx: 30, hz: 20 } as Rect,
  /** heading +X along z: a gate, then stop in the box */
  parking: { gateX: 140, z: 0, box: { x: 196, z: 0, hx: 2.6, hz: 1.7 } as Rect },
  /** head pin; the rack opens toward +X */
  bowling: { x: 190, z: 47 },
  /** a giant loop you can't ride yet; you drive at it heading -X */
  loop: { x: 24, z: 47, r: 9 },
  planters: [
    { x: 140, z: 78, r: 4 },
    { x: 92, z: 24, r: 4 },
    { x: 160, z: 24, r: 4 },
  ],
};

/** A closed ring of barrier round a planter. */
function ringWalls(x: number, z: number, r: number, n = 10): WallSegment[] {
  const out: WallSegment[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const ax = x + Math.cos(a0) * r;
    const az = z + Math.sin(a0) * r;
    const bx = x + Math.cos(a1) * r;
    const bz = z + Math.sin(a1) * r;
    out.push({ x: (ax + bx) / 2, z: (az + bz) / 2, yaw: Math.atan2(bx - ax, bz - az), length: Math.hypot(bx - ax, bz - az) });
  }
  return out;
}

const S = PADDOCK_SPOTS;
const EXTRA_WALLS: WallSegment[] = [
  ...S.planters.flatMap((p) => ringWalls(p.x, p.z, p.r)),
  // the loop is closed: a barrier across its foot
  { x: S.loop.x - 5, z: S.loop.z, yaw: 0, length: 10 },
];

export const PADDOCK: TrackDef = {
  id: 'paddock',
  name: 'Paddock',
  layout: [
    { straight: 94 },
    { turn: 90, r: 32 },
    { straight: 164 },
    { turn: 90, r: 32 },
    { straight: 94 },
    { turn: 90, r: 32 },
    { straight: 164 },
    { turn: 90, r: 32 },
  ],
  width: 22,
  verge: 5,
  laps: 1,
  startAt: 0.05,
  boostPads: [{ at: 0.3, lateral: 0 }, { at: 0.8, lateral: 0 }],
  theme: 'paddock',
  openInfield: true,
  extraWalls: EXTRA_WALLS,
  palette: {
    grass: 0x7fa85a,
    road: 0x4b4856,
    sky: 0x6f7fd6,
    horizon: 0xffc58f,
    skyLight: 0xffd9b8,
    groundLight: 0x6b5a7a,
    ambient: 1.7,
    sun: 0xffb877,
    sunIntensity: 2.3,
  },
};

/** Signed distance from the ring road's centreline rectangle (negative inside it). */
export function ringDistance(x: number, z: number): number {
  const qx = Math.abs(x - RING.x) - (RING.hx - RING.r);
  const qz = Math.abs(z - RING.z) - (RING.hz - RING.r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
  return out + Math.min(Math.max(qx, qz), 0) - RING.r;
}

export function inRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return Math.abs(x - r.x) <= r.hx + pad && Math.abs(z - r.z) <= r.hz + pad;
}

/**
 * What the ground is: everything inside the ring road's outer edge is paved,
 * the pond is slow going (unless you're flying over it), the verge is grass.
 */
export function paddockSurface(x: number, z: number, airborne: boolean): 'road' | 'grass' {
  if (!airborne && inRect(S.pond, x, z, -0.6)) return 'grass';
  return ringDistance(x, z) <= PADDOCK.width / 2 + 0.6 ? 'road' : 'grass';
}
