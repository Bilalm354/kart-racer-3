/**
 * The daily track (docs/daily-track-plan.md): one new 1-lap track every UTC
 * day, generated from the date, so every phone and the server build the same
 * one. The layout stitches corners inspired by famous ones with straights,
 * then closes the loop by solving the lengths of two straights. A layout that
 * breaks a rule (too tight, crosses itself, barriers on the road...) is
 * re-rolled from the next seed, deterministically.
 *
 * Pure and bit-exact like the sim (detMath, a seeded PRNG, never
 * Math.random): the server rebuilds the track from the date to verify runs.
 * Relative imports end in .js (the API loads this as an ES module).
 */
import { cos, hypot, sin } from '../core/detMath.js';
import { autopilot } from '../sim/autopilot.js';
import { hashString } from '../sim/items.js';
import { createKartState, stepKart } from '../sim/kartPhysics.js';
import { Race } from '../sim/race.js';
import { TrackPath } from './trackPath.js';
import { TRACKS, type TrackDef, type TrackPiece } from './tracks.js';
import { computeWalls } from './walls.js';

/** The first daily track; the archive starts here. */
export const DAILY_LAUNCH = '2026-12-16';
export const DAILY_PREFIX = 'daily-';

const WIDTH = 20;
const VERGE = 4;
/** the start straight is at least this long: room to boost */
const MIN_START_STRAIGHT = 120;
/** a lap of about 40-50 s */
const MIN_LENGTH = 1450;
const MAX_LENGTH = 1950;
/** a corner tighter than this (radius, m) is a hairpin; a daily has one or two */
const HAIRPIN_RADIUS = 25;
/** two bits of road further apart along the lap than this must be this far apart in space */
const SELF_GAP_ALONG = 80;
const SELF_GAP = WIDTH + 2 * VERGE + 1;

/** A named corner from the pool: its pieces, written for a left-handed loop. */
interface CornerDef {
  name: string;
  pieces: TrackPiece[];
  hairpin?: boolean;
}

/** Corners inspired by famous ones (radii scaled to karts). */
const CORNERS: CornerDef[] = [
  { name: 'Loews-style hairpin', hairpin: true, pieces: [{ turn: 180, r: 17.5 }] },
  { name: 'La Source-style hairpin', hairpin: true, pieces: [{ turn: 165, r: 19 }] },
  { name: 'Maggotts-style esses', pieces: [{ turn: 40, r: 70 }, { straight: 12 }, { turn: -40, r: 70 }, { straight: 12 }, { turn: 40, r: 70 }] },
  { name: 'Eau Rouge-style flick', pieces: [{ turn: -25, r: 60 }, { turn: 55, r: 55 }, { turn: -20, r: 70 }] },
  { name: 'Parabolica-style sweeper', pieces: [{ turn: 70, r: 42 }, { turn: 60, r: 75 }] },
  { name: 'Copse-style fast corner', pieces: [{ turn: 85, r: 65 }] },
  { name: 'Spoon-style double apex', pieces: [{ turn: 50, r: 34 }, { straight: 14 }, { turn: 70, r: 40 }] },
  { name: '130R-style kink', pieces: [{ turn: 35, r: 110 }] },
  { name: 'Turn 8-style long corner', pieces: [{ turn: 55, r: 55 }, { turn: 45, r: 62 }, { turn: 50, r: 55 }] },
  { name: 'Senna S-style', pieces: [{ turn: 50, r: 30 }, { straight: 8 }, { turn: -50, r: 30 }] },
  { name: 'Stowe-style corner', pieces: [{ turn: 80, r: 45 }] },
  { name: 'Lesmo-style corner', pieces: [{ turn: 90, r: 36 }] },
  { name: 'Becketts-style chicane', pieces: [{ turn: -40, r: 40 }, { straight: 6 }, { turn: 70, r: 38 }] },
  { name: 'Bus Stop-style chicane', pieces: [{ turn: -55, r: 28 }, { straight: 5 }, { turn: 55, r: 28 }] },
  { name: 'Corkscrew-style S', pieces: [{ turn: 60, r: 30 }, { straight: 4 }, { turn: -75, r: 28 }] },
  { name: 'Variante-style chicane', pieces: [{ turn: -45, r: 32 }, { straight: 4 }, { turn: 80, r: 30 }, { straight: 4 }, { turn: -35, r: 40 }] },
  { name: 'Adelaide-style hairpin', hairpin: true, pieces: [{ turn: 160, r: 18 }] },
];

const THEMES = ['meadow', 'canyon', 'jungle', 'alpine'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A corner of the day's track: its name and where it starts along the lap (m from the start line). */
export interface DailyCorner {
  name: string;
  at: number;
}

export interface DailyTrack {
  date: string;
  def: TrackDef;
  corners: DailyCorner[];
  /** the seed tried before this one closed cleanly (0 = first go) */
  rerolls: number;
}

/** mulberry32: a small seeded PRNG built from exact integer operations. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Is this a real calendar date, written YYYY-MM-DD? */
export function isDate(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.toISOString().slice(0, 10) === date;
}

/** Today's date, UTC, as YYYY-MM-DD. */
export const todayUtc = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

export const dailyId = (date: string) => `${DAILY_PREFIX}${date}`;

/** The date of a daily track id, or null if it isn't one. */
export function dailyDate(trackId: string): string | null {
  if (!trackId.startsWith(DAILY_PREFIX)) return null;
  const date = trackId.slice(DAILY_PREFIX.length);
  return isDate(date) ? date : null;
}

/** A daily id the server takes: a real date from launch to today (UTC), never one ahead. */
export function isOpenDaily(trackId: string, now = Date.now()): boolean {
  const date = dailyDate(trackId);
  return date !== null && date >= DAILY_LAUNCH && date <= todayUtc(now);
}

/** Every daily from launch to today, newest first. */
export function dailyArchive(now = Date.now()): string[] {
  const out: string[] = [];
  const end = todayUtc(now);
  for (let t = Date.parse(`${DAILY_LAUNCH}T00:00:00Z`); ; t += 86_400_000) {
    const d = todayUtc(t);
    if (d > end) break;
    out.push(d);
  }
  return out.reverse();
}

/** "16 Dec" */
export function dailyLabel(date: string): string {
  const m = DATE_RE.exec(date);
  return m ? `${+m[3]!} ${MONTHS[+m[2]! - 1]}` : date;
}

/** Walk pieces from the origin heading +Z; the end point and heading (exactly as layoutPoints walks). */
function walk(pieces: TrackPiece[]): { x: number; z: number; h: number; headings: number[] } {
  let x = 0;
  let z = 0;
  let h = 0;
  const headings: number[] = [];
  for (const p of pieces) {
    headings.push(h);
    if ('straight' in p) {
      x += sin(h) * p.straight;
      z += cos(h) * p.straight;
    } else {
      const total = (p.turn * Math.PI) / 180;
      const chord = 2 * p.r * sin(Math.abs(total) / 2);
      const mid = h + total / 2;
      x += sin(mid) * chord;
      z += cos(mid) * chord;
      h += total;
    }
  }
  return { x, z, h, headings };
}

const pieceLength = (p: TrackPiece) => ('straight' in p ? p.straight : (Math.abs(p.turn) * Math.PI * p.r) / 180);
const mirror = (p: TrackPiece, dir: number): TrackPiece => ('straight' in p ? { ...p } : { turn: p.turn * dir, r: p.r });

/** One try at a layout from a seed: the pieces and named corners, or null if it can't close. */
function attempt(seed: number): { layout: TrackPiece[]; corners: { name: string; piece: number }[]; theme: (typeof THEMES)[number] } | null {
  const rand = rng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
  const dir = rand() < 0.5 ? 1 : -1;
  const theme = pick(THEMES);
  // 6-9 named corners, no repeats, one or two hairpins, short straights between;
  // a corner turns against the loop when the turning left can't take it, and now and then anyway
  const count = between(6, 9);
  const hairpinSlots = new Set([between(0, count - 2)]);
  if (rand() < 0.5) hairpinSlots.add(between(0, count - 2));
  const layout: TrackPiece[] = [{ straight: 0 }];
  const corners: { name: string; piece: number }[] = [];
  const used = new Set<CornerDef>();
  const turnOf = (c: CornerDef) => c.pieces.reduce((t, p) => t + ('turn' in p ? p.turn : 0), 0);
  let turned = 0;
  for (let i = 0; i < count; i++) {
    const options = CORNERS.filter((c) => !!c.hairpin === hairpinSlots.has(i) && !used.has(c));
    if (!options.length) return null;
    const c = pick(options);
    used.add(c);
    const t = turnOf(c);
    const room = 340 - turned - (count - 1 - i) * 10;
    const against = t > room || (Math.abs(t) <= 90 && rand() < 0.3) ? -1 : 1;
    turned += against * t;
    corners.push({ name: c.name, piece: layout.length });
    layout.push(...c.pieces.map((p) => mirror(p, dir * against)));
    layout.push({ straight: between(12, 45) });
  }
  // the last corner turns whatever is left to come round to the start heading
  const rest = (dir * 2 * Math.PI - walk(layout).h) * (180 / Math.PI);
  if (rest * dir < 20 || rest * dir > 200) return null;
  layout.push({ turn: rest, r: between(38, 55) });
  // the second solved straight: the one most across the start straight
  const { headings } = walk(layout);
  let across = -1;
  let best = 0;
  layout.forEach((p, i) => {
    if (i === 0 || !('straight' in p)) return;
    const s = Math.abs(sin(headings[i]!));
    if (s > best) {
      best = s;
      across = i;
    }
  });
  if (across < 0 || best < 0.6) return null;
  // solve start straight a (heading +Z) and the across straight's extra b so the loop closes
  const end = walk(layout);
  const hb = headings[across]!;
  // a*(0,1) + b*(sin hb, cos hb) = -(x, z)
  const b = -end.x / sin(hb);
  const a = -end.z - b * cos(hb);
  const base = (layout[across] as { straight: number }).straight;
  if (a < MIN_START_STRAIGHT || base + b < 20) return null;
  layout[0] = { straight: a };
  layout[across] = { straight: base + b };
  const length = layout.reduce((sum, p) => sum + pieceLength(p), 0);
  if (length < MIN_LENGTH || length > MAX_LENGTH) return null;
  return { layout, corners, theme };
}

/** The rules a daily layout must keep (the same ones tests/track.test.ts holds the fixed tracks to). */
export function dailyProblem(def: TrackDef, path = new TrackPath(def)): string | null {
  const minRadius = Math.min(...path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature))));
  if (minRadius <= def.width / 2 + def.verge) return 'too tight';
  const tight = path.samples.map((p) => Math.abs(p.curvature) > 1 / HAIRPIN_RADIUS);
  let hairpins = 0;
  tight.forEach((t, i) => {
    if (t && !tight[(i - 1 + tight.length) % tight.length]) hairpins++;
  });
  if (hairpins < 1 || hairpins > 2) return 'not one or two hairpins';
  // the road never comes near another part of itself
  const n = path.samples.length;
  const along = path.length / n;
  const skip = Math.ceil(SELF_GAP_ALONG / along);
  for (let i = 0; i < n; i += 2) {
    const p = path.samples[i]!;
    for (let j = i + skip; j < n; j += 2) {
      // close along the lap the other way round
      if (n - (j - i) < skip) break;
      const q = path.samples[j]!;
      if (hypot(p.x - q.x, p.z - q.z) < SELF_GAP) return 'crosses itself';
    }
  }
  // no barrier on the road
  for (const w of computeWalls(path, 4)) {
    for (let i = 0; i < n; i += 2) {
      const p = path.samples[i]!;
      if (hypot(p.x - w.x, p.z - w.z) < def.width / 2 + 0.5) return 'barrier on the road';
    }
  }
  return null;
}

/** drifting well must beat never drifting by at least this share of the lap */
const DRIFT_PAYS = 0.01;

/** An autopilot lap (as tests/track.test.ts drives one): its time and how far off the centre line it went. */
export function autopilotLap(path: TrackPath, drift: boolean): { ms: number | null; maxLateral: number } {
  const def = path.def;
  const startS = def.startAt * path.length;
  const spawnS = path.wrap(startS - 8);
  const f = path.frameAt(spawnS);
  const kart = createKartState(f.x, f.z, path.yawAt(spawnS));
  const race = new Race({ laps: 1, trackLength: path.length, startS, checkpointCount: 12, countdownSeconds: 0.01 });
  let proj = path.project(kart.x, kart.z);
  let maxLateral = 0;
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 120 && race.phase !== 'finished'; i++) {
    const surface = Math.abs(proj.lateral) <= def.width / 2 ? 'road' : 'grass';
    stepKart(kart, autopilot(kart, path, proj.s, { drift }), { surface, onBoostPad: false }, dt);
    kart.x += kart.vx * dt;
    kart.z += kart.vz * dt;
    kart.vy = 0;
    const next = path.project(kart.x, kart.z, proj.index);
    race.update(dt, proj.s, next.s);
    proj = next;
    maxLateral = Math.max(maxLateral, Math.abs(proj.lateral));
  }
  return { ms: race.phase === 'finished' ? race.lapTimes[0]! : null, maxLateral };
}

/** The autopilot finishes inside the barriers, and drifting pays. */
function driveProblem(path: TrackPath): string | null {
  const grip = autopilotLap(path, false);
  const drift = autopilotLap(path, true);
  const edge = path.def.width / 2 + path.def.verge;
  if (grip.ms === null || drift.ms === null || grip.maxLateral >= edge || drift.maxLateral >= edge) return 'autopilot off the track';
  if (drift.ms > grip.ms * (1 - DRIFT_PAYS)) return 'drifting does not pay';
  return null;
}

const cache = new Map<string, DailyTrack>();

/** The track of a date (YYYY-MM-DD). Built once per date and kept. */
export function dailyTrack(date: string): DailyTrack {
  const hit = cache.get(date);
  if (hit) return hit;
  const base = hashString(`daily:${date}`);
  for (let n = 0; n < 2000; n++) {
    const got = attempt((base + Math.imul(n, 0x9e3779b1)) >>> 0);
    if (!got) continue;
    const palette = TRACKS.find((t) => t.theme === got.theme)?.palette ?? TRACKS[0]!.palette;
    const startMetres = 30;
    const length = got.layout.reduce((sum, p) => sum + pieceLength(p), 0);
    const def: TrackDef = {
      id: dailyId(date),
      name: `Daily · ${dailyLabel(date)}`,
      layout: got.layout,
      width: WIDTH,
      verge: VERGE,
      laps: 1,
      startAt: startMetres / length,
      boostPads: [
        { at: (startMetres + 70) / length, lateral: -4 },
        { at: (startMetres + 70) / length, lateral: 4 },
      ],
      theme: got.theme,
      palette: { ...palette },
    };
    const path = new TrackPath(def);
    if (dailyProblem(def, path) || driveProblem(path)) continue;
    // where each named corner starts, in metres after the start line
    const startS = def.startAt * path.length;
    let s = 0;
    const at = got.layout.map((p) => {
      const here = s;
      s += pieceLength(p);
      return here;
    });
    const scale = path.length / s;
    const corners = got.corners.map((c) => ({ name: c.name, at: path.wrap(at[c.piece]! * scale - startS) }));
    const track = { date, def, corners, rerolls: n };
    cache.set(date, track);
    return track;
  }
  throw new Error(`No daily track closes for ${date}`);
}

/** The daily def for a track id, or undefined if it isn't a (real) daily. */
export function dailyDef(trackId: string): TrackDef | undefined {
  const date = dailyDate(trackId);
  return date ? dailyTrack(date).def : undefined;
}
