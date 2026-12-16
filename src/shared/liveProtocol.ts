/**
 * Live races for 2 to 4 players (docs/multiplayer-plan.md, phase 3; docs/menu-plan.md, phase 4): the messages
 * between a phone and its room on the live server. Shared by the game, the
 * Cloudflare worker (party/) and scripts/dev-live.ts. No imports, so the
 * game doesn't pull in server code.
 *
 * Control messages are short JSON text frames. Kart poses are binary frames
 * the room relays to the other player untouched.
 */

export const LIVE_LAPS = 3;
/** seats in a room; a race starts with 2 or more, everyone seated and ready */
export const LIVE_PLAYERS = 4;
export const MIN_LIVE_PLAYERS = 2;
/** a room nobody has touched for this long closes */
export const ROOM_IDLE_MS = 10 * 60 * 1000;
/** time between "both ready" and GO: the game's 3 s countdown plus slack for the start message */
export const START_LEAD_MS = 4500;
/** everyone ready: a "Race starting" banner this long (anyone can still cancel), then the room's start */
export const START_DELAY_MS = 5000;
/** a racer who drops out gets this long to come back before the AI drives for them */
export const RECONNECT_GRACE_MS = 10_000;
/** poses are sampled this often, like ghosts ... */
export const POSE_HZ = 20;
/** ... and sent this many to a frame (~6.7 frames a second) */
export const POSES_PER_FRAME = 3;
/** the rival is drawn this far behind its newest pose, so there is always one to interpolate to */
export const RIVAL_DELAY_S = 0.25;
/** frames bigger than this, or more of them than this a second, are dropped */
export const MAX_FRAME_BYTES = 1024;
export const MAX_FRAMES_PER_S = 20;
/** a finished race's input replay (3 laps is ~20-60 KB), relayed once to the rival */
const MAX_REPLAY_FRAME_BYTES = 100_000;
const MAX_NAME = 16;
/** kart colours a player can pick (render/kartModel.ts KART_COLORS) */
const MAX_COLOR = 15;

/** kart liveries a player can pick (render/kartModel.ts LIVERIES; append only, a test keeps them equal) */
export const LIVE_LIVERIES = ['none', 'stripes', 'flames'] as const;

/** How a player's kart looks beyond its colour (render/kartModel.ts KartLook): looks only, never the sim. */
export interface LiveLook {
  livery: (typeof LIVE_LIVERIES)[number];
  /** race number 1-99, null for none */
  number: number | null;
  /** the name plate on the back, null if it's off */
  plate: string | null;
}

/** 'starting': everyone is ready and the race begins at `startAt` (a banner counts down, nobody is on the grid yet) */
export type RoomPhase = 'lobby' | 'starting' | 'countdown' | 'racing' | 'done';

export interface PublicSlot {
  name: string;
  /** the kart colour the player picked (index into KART_COLORS), null if their game didn't say */
  color: number | null;
  /** livery, number and name plate, null (or absent) if their game didn't say */
  look?: LiveLook | null;
  ready: boolean;
  connected: boolean;
  /** race time in ms the player reported at the finish (provisional until the replay verifies) */
  finishMs: number | null;
  /** 'left' = quit the race on purpose */
  left: boolean;
  /** the map they are driving practice laps on while they wait (a track id or PRACTICE_MAP), null if not */
  practice?: string | null;
}

/** the small practice-only map (not a race track: no boards, no ruleset) */
export const PRACTICE_MAP = 'paddock';

/** one race of a room's course: a track and the rules it's raced under */
export interface CourseTrack {
  trackId: string;
  ruleset: string;
}

/**
 * A room's speed class, picked with the track: 'easy' races every kart slower
 * with soft barriers (sim/easy.ts). A room on a class shows it in its view's
 * `ruleset` as a suffix (`liveRuleset`), so a game that doesn't know the class
 * (an older one) sees a ruleset it doesn't have and asks for a reload.
 */
export type LiveSpeed = 'normal' | 'easy';
export const LIVE_SPEEDS: readonly LiveSpeed[] = ['normal', 'easy'];

/** The ruleset a room's view carries: the track's own, plus the class if it isn't normal. */
export function liveRuleset(ruleset: string, speed: string | undefined): string {
  return !speed || speed === 'normal' ? ruleset : `${ruleset}_${speed}`;
}

/** A room's speed class, or null if this game doesn't know it (a newer game made the room: reload). */
export function roomSpeed(v: { speed?: string }): LiveSpeed | null {
  const s = v.speed ?? 'normal';
  return (LIVE_SPEEDS as readonly string[]).includes(s) ? (s as LiveSpeed) : null;
}

/** most tracks a live Grand Prix can have */
const MAX_GP_TRACKS = 8;
/** Grand Prix points for 1st to 4th (nothing for not finishing) */
export const LIVE_GP_POINTS = [10, 7, 5, 3] as const;

/** A live Grand Prix: races every track in order, points per race. */
export interface LiveGp {
  tracks: CourseTrack[];
  /** the race being run (or next up), index into tracks */
  index: number;
  /** points per seat so far, and what the last race gave */
  points: number[];
  gained: number[];
  /** races with points awarded */
  raced: number;
}

/** Client -> room */
export type ClientMsg =
  /** first message on every connection: creates the room (with `create`) or joins / rejoins it */
  | { t: 'hello'; name: string; token: string; color?: number; look?: LiveLook; create?: { trackId: string; ruleset: string; creator?: boolean; gp?: CourseTrack[] } }
  /** between races, from the seat whose pick it is: race this track next, or (2+ tracks) a Grand Prix over them */
  | { t: 'course'; tracks: CourseTrack[]; speed?: LiveSpeed }
  /** the player changed their kart's colour or looks (Garage): rivals see it from the next race */
  | { t: 'look'; color: number; look?: LiveLook }
  /** driving practice laps on a map while they wait (null: back in the lobby) */
  | { t: 'practice'; map: string | null }
  | { t: 'ping'; c: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'finish'; ms: number }
  /**
   * After the finish: lap times and input replay, relayed to the rival, whose
   * phone re-simulates it (src/shared/verifyReplay.ts) to check the time
   */
  | { t: 'replay'; lapTimes: number[]; replay: unknown }
  | { t: 'leave' };

export type LiveError =
  /** joining a code nobody has created (or that has closed) */
  | 'missing'
  /** creating a code that is in use: pick another */
  | 'taken'
  | 'full'
  | 'bad';

/** Room -> client */
export type ServerMsg =
  | {
      t: 'room';
      code: string;
      you: number;
      trackId: string;
      /** the track's ruleset, with the speed class on the end (liveRuleset) */
      ruleset: string;
      /** the next race's speed class (absent from older servers: normal); a game that doesn't know it must not race */
      speed?: string;
      laps: number;
      phase: RoomPhase;
      /** server time of GO for the current race (also its id), null before the first */
      goAt: number | null;
      /** made from a "race the creator" ping */
      creator: boolean;
      /** a Grand Prix over several tracks, or null for single races */
      gp: LiveGp | null;
      /** the seat whose turn it is to pick the next track (it rotates by seat after each race or Grand Prix) */
      picker: number;
      /** the next race's track is picked: until it is, nobody can ready */
      picked: boolean;
      /** phase 'starting': server time everyone is pulled to the grid */
      startAt: number | null;
      slots: (PublicSlot | null)[];
    }
  | { t: 'pong'; c: number; s: number }
  /** the rival's replay (see ClientMsg 'replay'); `goAt` says which race it was */
  | { t: 'replay'; slot: number; goAt: number | null; lapTimes: number[]; replay: unknown }
  | { t: 'error'; error: LiveError };

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const ID_RE = /^[a-z0-9-]{1,40}$/;
const RULESET_RE = /^[A-Za-z0-9_-]{1,64}$/;

function cleanLiveName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, MAX_NAME) : '';
  return s || 'Player';
}

function parseCourse(raw: unknown): CourseTrack[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_GP_TRACKS) return null;
  const out: CourseTrack[] = [];
  for (const x of raw as unknown[]) {
    const c = x as Record<string, unknown> | null;
    if (!c || typeof c.trackId !== 'string' || !ID_RE.test(c.trackId)) return null;
    if (typeof c.ruleset !== 'string' || !RULESET_RE.test(c.ruleset)) return null;
    out.push({ trackId: c.trackId, ruleset: c.ruleset });
  }
  return out;
}

/** A kart look from a client, checked; null if it isn't one (unknown liveries, numbers out of range). */
export function parseLook(raw: unknown): LiveLook | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (!(LIVE_LIVERIES as readonly unknown[]).includes(o.livery)) return null;
  const n = o.number;
  if (n !== null && !(Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 99)) return null;
  let plate: string | null = null;
  if (typeof o.plate === 'string') {
    plate = o.plate.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, MAX_NAME) || null;
  } else if (o.plate !== null && o.plate !== undefined) return null;
  return { livery: o.livery as LiveLook['livery'], number: n as number | null, plate };
}

/** Parse and check a client's JSON message; null if it isn't one. */
export function parseClientMsg(text: string): ClientMsg | null {
  // only a replay may be big
  if (text.length > MAX_FRAME_BYTES && (text.length > MAX_REPLAY_FRAME_BYTES || !text.startsWith('{"t":"replay"'))) return null;
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const o = m as Record<string, unknown>;
  switch (o.t) {
    case 'hello': {
      if (typeof o.token !== 'string' || !TOKEN_RE.test(o.token)) return null;
      const msg: ClientMsg = { t: 'hello', name: cleanLiveName(o.name), token: o.token };
      if (Number.isInteger(o.color) && (o.color as number) >= 0 && (o.color as number) <= MAX_COLOR) msg.color = o.color as number;
      const look = parseLook(o.look);
      if (look) msg.look = look;
      if (o.create !== undefined) {
        const c = o.create as Record<string, unknown> | null;
        if (!c || typeof c.trackId !== 'string' || !ID_RE.test(c.trackId)) return null;
        if (typeof c.ruleset !== 'string' || !RULESET_RE.test(c.ruleset)) return null;
        msg.create = { trackId: c.trackId, ruleset: c.ruleset, creator: c.creator === true };
        if (c.gp !== undefined) {
          const gp = parseCourse(c.gp);
          if (!gp || gp.length < 2) return null;
          msg.create.gp = gp;
        }
      }
      return msg;
    }
    case 'course': {
      const tracks = parseCourse(o.tracks);
      if (!tracks) return null;
      if (o.speed === undefined || o.speed === 'normal') return { t: 'course', tracks };
      return o.speed === 'easy' ? { t: 'course', tracks, speed: 'easy' } : null;
    }
    case 'look': {
      if (!(Number.isInteger(o.color) && (o.color as number) >= 0 && (o.color as number) <= MAX_COLOR)) return null;
      const look = parseLook(o.look);
      return look ? { t: 'look', color: o.color as number, look } : { t: 'look', color: o.color as number };
    }
    case 'practice':
      if (o.map === null) return { t: 'practice', map: null };
      return typeof o.map === 'string' && ID_RE.test(o.map) ? { t: 'practice', map: o.map } : null;
    case 'ping':
      return typeof o.c === 'number' && Number.isFinite(o.c) ? { t: 'ping', c: o.c } : null;
    case 'ready':
      return { t: 'ready', ready: o.ready !== false };
    case 'finish':
      return typeof o.ms === 'number' && o.ms > 0 && o.ms < 30 * 60 * 1000 ? { t: 'finish', ms: Math.round(o.ms) } : null;
    case 'replay': {
      const laps = o.lapTimes;
      if (!Array.isArray(laps) || laps.length > 10 || !laps.every((x) => Number.isInteger(x) && x > 0)) return null;
      if (!o.replay || typeof o.replay !== 'object') return null;
      return { t: 'replay', lapTimes: laps as number[], replay: o.replay };
    }
    case 'leave':
      return { t: 'leave' };
    default:
      return null;
  }
}

// ---- poses ----

/** One sample of a kart, as the rival's phone sends it. */
export interface LivePose {
  /** seconds since GO on the sender's sim */
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** forward speed, m/s */
  speed: number;
  drift: -1 | 0 | 1;
  /** distance covered in the race, metres (RaceSim.progress) */
  progress: number;
  /** drift charge 0-3 (spark colour); 0 if the sender's game didn't say */
  driftLevel?: number;
  /** boost seconds left, how hard it is burning (0-1) and its strength (x2/x3 combos burn > 1.1 / 1.3) */
  boostTime?: number;
  boostPower?: number;
  boostStrength?: number;
}

/**
 * Fields per pose by frame version: 1 = position and drift, 2 = also drift
 * charge and boost, 3 = as 2 with the sender's seat in the header (rooms of
 * up to 4: the room relays every frame to every other seat).
 */
const POSE_FIELDS: Record<number, number> = { 1: 8, 2: 12, 3: 12, 4: 12 };
const POSE_VERSION = 3;
/**
 * 4 = as 3, from a player on practice laps (times on the room's clock, not
 * since a GO): kept apart so a practice frame never lands in a race.
 */
const PRACTICE_VERSION = 4;
/** header floats by version: [version, count] or [version, count, seat] */
const HEADER: Record<number, number> = { 1: 2, 2: 2, 3: 3, 4: 3 };

/** [3, count, seat, then 12 floats per pose] as float32: 3 poses = 156 bytes. */
export function encodePoses(poses: LivePose[], seat = 0, practice = false): ArrayBuffer {
  const f = POSE_FIELDS[POSE_VERSION]!;
  const h = HEADER[POSE_VERSION]!;
  const a = new Float32Array(h + poses.length * f);
  a[0] = practice ? PRACTICE_VERSION : POSE_VERSION;
  a[1] = poses.length;
  a[2] = seat;
  poses.forEach((p, i) => {
    a.set([
      p.t, p.x, p.y, p.z, p.yaw, p.speed, p.drift, p.progress,
      p.driftLevel ?? 0, p.boostTime ?? 0, p.boostPower ?? 0, p.boostStrength ?? 1,
    ], h + i * f);
  });
  return a.buffer;
}

/** Decodes a pose frame; `seat` is null for frames from an older game (2-seat rooms only). */
export function decodeFrame(buf: ArrayBuffer): { seat: number | null; poses: LivePose[]; practice: boolean } | null {
  if (buf.byteLength % 4 !== 0 || buf.byteLength < 8 || buf.byteLength > MAX_FRAME_BYTES) return null;
  const a = new Float32Array(buf);
  const n = a[1]!;
  const f = POSE_FIELDS[a[0]!];
  const h = HEADER[a[0]!] ?? 2;
  if (!f || !Number.isInteger(n) || a.length !== h + n * f) return null;
  let seat: number | null = null;
  if (h > 2) {
    seat = a[2]!;
    if (!Number.isInteger(seat) || seat < 0 || seat >= LIVE_PLAYERS) return null;
  }
  const out: LivePose[] = [];
  for (let i = 0; i < n; i++) {
    const o = h + i * f;
    const v = Array.from(a.subarray(o, o + f));
    if (!v.every(Number.isFinite)) return null;
    const d = v[6]!;
    const pose: LivePose = { t: v[0]!, x: v[1]!, y: v[2]!, z: v[3]!, yaw: v[4]!, speed: v[5]!, drift: d < -0.5 ? -1 : d > 0.5 ? 1 : 0, progress: v[7]! };
    if (f >= 12) {
      pose.driftLevel = Math.max(0, Math.min(3, Math.round(v[8]!)));
      pose.boostTime = Math.max(0, Math.min(10, v[9]!));
      pose.boostPower = Math.max(0, Math.min(1, v[10]!));
      pose.boostStrength = Math.max(0, Math.min(2, v[11]!));
    }
    out.push(pose);
  }
  return { seat, poses: out, practice: a[0] === PRACTICE_VERSION };
}

/** The poses of a frame (any version). */
export function decodePoses(buf: ArrayBuffer): LivePose[] | null {
  return decodeFrame(buf)?.poses ?? null;
}
