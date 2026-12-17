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
import { TRACKS, type TrackDef, type TrackPiece, type TrackTheme } from './tracks.js';
import { computeWalls } from './walls.js';

/** The first daily track; the archive starts here. */
export const DAILY_LAUNCH = '2026-12-16';
export const DAILY_PREFIX = 'daily-';

/**
 * The first day of the v3 generator: shorter tracks, no long straights, and
 * room to breathe after a hairpin or a run of tight corners. Days before it
 * keep v2 exactly (their boards depend on it).
 */
export const DAILY_V3_FROM = '2026-12-18';

const WIDTH = 20;
const VERGE = 4;

/** What a generator version builds. */
interface GenRules {
  corners: [number, number];
  /** the start straight (solved): room to boost */
  start: [number, number];
  /** the other solved straight, the one most across the start */
  across: [number, number];
  length: [number, number];
  /** start line and pads, metres into the start straight */
  startLine: number;
  padsAfter: number;
  /** v3: a gap after hairpins and runs of tight corners (pacingProblem) */
  pacing: boolean;
}

/** v2: 6-9 corners, 1450-1950 m, a 120 m+ start straight (~38-48 s) */
const V2: GenRules = {
  corners: [6, 9], start: [120, Infinity], across: [20, Infinity], length: [1450, 1950], startLine: 30, padsAfter: 70, pacing: false,
};
/** v3: 5-7 corners, 850-1150 m (like the fixed tracks), every straight short */
const V3: GenRules = {
  corners: [5, 7], start: [55, 80], across: [30, 60], length: [850, 1150], startLine: 30, padsAfter: 22, pacing: true,
};
export const dailyVersion = (date: string): 2 | 3 => (date >= DAILY_V3_FROM ? 3 : 2);

/** v3 pacing: a turn this tight (radius, m) is a "tight corner" */
const TIGHT_RADIUS = 40;
/** v3 pacing: a straight this long resets a run of tight corners; one follows every hairpin */
const BREATHER = 30;
/** v3 pacing: at most this many tight corners in a row without a breather */
const MAX_TIGHT_RUN = 2;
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

/** v2's themes, picked by the layout's RNG (so they stay as they were) */
const THEMES = ['meadow', 'canyon', 'jungle', 'alpine'] as const;
/** v3: every theme, picked from its own hash of the date (the layout RNG is untouched) */
const V3_THEMES: readonly TrackTheme[] = ['meadow', 'canyon', 'jungle', 'alpine', 'beach', 'volcano', 'autumn'];

type Palette = TrackDef['palette'];
/** Palettes of the themes no fixed track uses (look only: the ruleset ignores them). */
const DAILY_PALETTES: Partial<Record<TrackTheme, Palette>> = {
  beach: {
    grass: 0xf0d9a0, road: 0x5b5d66, sky: 0x3fa9f5, horizon: 0xc9f1ff,
    skyLight: 0xf2fbff, groundLight: 0xd8b878, ambient: 1.8, sun: 0xfff3d6, sunIntensity: 2.8, dust: 0xead39a,
  },
  volcano: {
    grass: 0x2b2427, road: 0x625d5c, sky: 0x4a3352, horizon: 0xf08a5a,
    skyLight: 0xffc9a8, groundLight: 0x5a2f24, ambient: 1.6, sun: 0xffb27a, sunIntensity: 2.4, dust: 0x4a4042,
  },
  autumn: {
    grass: 0x9aa64a, road: 0x4f4b4f, sky: 0x6fa6dc, horizon: 0xffe0b0,
    skyLight: 0xfff0d6, groundLight: 0x8a6a33, ambient: 1.8, sun: 0xffdcaa, sunIntensity: 2.5, dust: 0xa8783e,
  },
};

const paletteOf = (theme: TrackTheme): Palette =>
  DAILY_PALETTES[theme] ?? TRACKS.find((t) => t.theme === theme)?.palette ?? TRACKS[0]!.palette;

/** The day's theme: v2 keeps the one its layout drew; v3 draws from all seven by the date alone. */
const themeOf = (date: string, drawn: TrackTheme): TrackTheme =>
  dailyVersion(date) === 3 ? V3_THEMES[(hashString(`theme:${date}`) >>> 0) % V3_THEMES.length]! : drawn;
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
function attempt(seed: number, rules: GenRules): { layout: TrackPiece[]; corners: { name: string; piece: number }[]; theme: (typeof THEMES)[number] } | null {
  const rand = rng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
  const dir = rand() < 0.5 ? 1 : -1;
  const theme = pick(THEMES);
  // 6-9 named corners, no repeats, one or two hairpins, short straights between;
  // a corner turns against the loop when the turning left can't take it, and now and then anyway
  const count = between(rules.corners[0], rules.corners[1]);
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
  // v3: lengthen the straight after a hairpin, and between two corners that both have tight turns
  if (rules.pacing) {
    // corner i spans pieces [starts[i], starts[i + 1] - 1); the closing turn is the last "corner"
    const starts = [...corners.map((c) => c.piece), layout.length - 1, layout.length];
    const tight = (i: number) => layout.slice(starts[i], starts[i + 1]).some((p) => 'turn' in p && p.r < TIGHT_RADIUS);
    corners.forEach((c, i) => {
      if (!CORNERS.find((d) => d.name === c.name)!.hairpin && !(tight(i) && tight(i + 1))) return;
      const gap = starts[i + 1]! - 1;
      const { straight } = layout[gap] as { straight: number };
      layout[gap] = { straight: Math.min(straight + BREATHER - 12, rules.across[1]) };
    });
  }
  if (rules.pacing) return closeV3(layout, corners, theme, rules, between);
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
  if (a < rules.start[0] || base + b < rules.across[0]) return null;
  layout[0] = { straight: a };
  layout[across] = { straight: base + b };
  const length = layout.reduce((sum, p) => sum + pieceLength(p), 0);
  if (length < rules.length[0] || length > rules.length[1]) return null;
  return { layout, corners, theme };
}

type Attempt = NonNullable<ReturnType<typeof attempt>>;

/**
 * v3 closes the loop with whichever two straights need the least stretch:
 * every pair is tried, the start straight included, and every straight must
 * stay short (rules.across[1]; the start straight within rules.start).
 */
function closeV3(
  layout: TrackPiece[], corners: Attempt['corners'], theme: Attempt['theme'], rules: GenRules, between: (lo: number, hi: number) => number,
): Attempt | null {
  layout[0] = { straight: between(rules.start[0], rules.start[1]) };
  const { x, z, headings } = walk(layout);
  const straights = layout.flatMap((p, i) => ('straight' in p ? [i] : []));
  const fits = (i: number, len: number) => (i === 0 ? len >= rules.start[0] && len <= rules.start[1] : len >= 12 && len <= rules.across[1]);
  let best: { i: number; j: number; li: number; lj: number } | null = null;
  for (const i of straights) {
    for (const j of straights) {
      if (j <= i) continue;
      const hi = headings[i]!;
      const hj = headings[j]!;
      // di*(sin hi, cos hi) + dj*(sin hj, cos hj) = -(x, z)
      const det = sin(hi) * cos(hj) - cos(hi) * sin(hj);
      if (Math.abs(det) < 0.5) continue;
      const li = (layout[i] as { straight: number }).straight + (-x * cos(hj) + z * sin(hj)) / det;
      const lj = (layout[j] as { straight: number }).straight + (x * cos(hi) - z * sin(hi)) / det;
      if (!fits(i, li) || !fits(j, lj)) continue;
      if (!best || Math.max(li, lj) < Math.max(best.li, best.lj)) best = { i, j, li, lj };
    }
  }
  if (!best) return null;
  layout[best.i] = { straight: best.li };
  layout[best.j] = { straight: best.lj };
  const length = layout.reduce((sum, p) => sum + pieceLength(p), 0);
  if (length < rules.length[0] || length > rules.length[1]) return null;
  if (pacingProblem(layout)) return null;
  return { layout, corners, theme };
}

/**
 * v3 pacing, round the whole loop: every hairpin is followed by a straight of
 * at least BREATHER m, and no more than MAX_TIGHT_RUN tight turns come in a row
 * without one. (A hairpin into a chicane into another tight corner was too much.)
 */
export function pacingProblem(layout: TrackPiece[]): string | null {
  const n = layout.length;
  // twice round, judging only the second lap, so a run over the start line counts
  let run = 0;
  let straight = 0;
  let afterHairpin = false;
  for (let k = 0; k <= 2 * n; k++) {
    const p = layout[k % n]!;
    const judged = k >= n;
    if ('straight' in p) {
      straight += p.straight;
      continue;
    }
    if (straight >= BREATHER) run = 0;
    else if (afterHairpin && judged) return 'no straight after a hairpin';
    straight = 0;
    afterHairpin = p.r < HAIRPIN_RADIUS;
    if (p.r < TIGHT_RADIUS && ++run > MAX_TIGHT_RUN && judged) return 'too many tight corners in a row';
  }
  return null;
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
  const rules = dailyVersion(date) === 3 ? V3 : V2;
  for (let n = 0; n < (rules.pacing ? 20_000 : 2000); n++) {
    const got = attempt((base + Math.imul(n, 0x9e3779b1)) >>> 0, rules);
    if (!got) continue;
    const theme = themeOf(date, got.theme);
    const palette = paletteOf(theme);
    const startMetres = rules.startLine;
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
        { at: (startMetres + rules.padsAfter) / length, lateral: -4 },
        { at: (startMetres + rules.padsAfter) / length, lateral: 4 },
      ],
      theme,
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
