/**
 * Live 2-player races (docs/multiplayer-plan.md, phase 3): the messages
 * between a phone and its room on the live server. Shared by the game, the
 * Cloudflare worker (party/) and scripts/dev-live.ts. No imports, so the
 * game doesn't pull in server code.
 *
 * Control messages are short JSON text frames. Kart poses are binary frames
 * the room relays to the other player untouched.
 */

export const LIVE_LAPS = 3;
export const LIVE_PLAYERS = 2;
/** a room nobody has touched for this long closes */
export const ROOM_IDLE_MS = 10 * 60 * 1000;
/** time between "both ready" and GO: the game's 3 s countdown plus slack for the start message */
export const START_LEAD_MS = 4500;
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
export const MAX_REPLAY_FRAME_BYTES = 100_000;
export const MAX_NAME = 16;
/** kart colours a player can pick (render/kartModel.ts KART_COLORS) */
export const MAX_COLOR = 15;

export type RoomPhase = 'lobby' | 'countdown' | 'racing' | 'done';

export interface PublicSlot {
  name: string;
  /** the kart colour the player picked (index into KART_COLORS), null if their game didn't say */
  color: number | null;
  ready: boolean;
  connected: boolean;
  /** race time in ms the player reported at the finish (provisional until the replay verifies) */
  finishMs: number | null;
  /** 'left' = quit the race on purpose */
  left: boolean;
}

/** Client -> room */
export type ClientMsg =
  /** first message on every connection: creates the room (with `create`) or joins / rejoins it */
  | { t: 'hello'; name: string; token: string; color?: number; create?: { trackId: string; ruleset: string; creator?: boolean } }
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
      ruleset: string;
      laps: number;
      phase: RoomPhase;
      /** server time of GO for the current race (also its id), null before the first */
      goAt: number | null;
      /** made from a "race the creator" ping */
      creator: boolean;
      slots: (PublicSlot | null)[];
    }
  | { t: 'pong'; c: number; s: number }
  /** the rival's replay (see ClientMsg 'replay'); `goAt` says which race it was */
  | { t: 'replay'; slot: number; goAt: number | null; lapTimes: number[]; replay: unknown }
  | { t: 'error'; error: LiveError };

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const ID_RE = /^[a-z0-9-]{1,40}$/;
const RULESET_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function cleanLiveName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, MAX_NAME) : '';
  return s || 'Player';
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
      if (o.create !== undefined) {
        const c = o.create as Record<string, unknown> | null;
        if (!c || typeof c.trackId !== 'string' || !ID_RE.test(c.trackId)) return null;
        if (typeof c.ruleset !== 'string' || !RULESET_RE.test(c.ruleset)) return null;
        msg.create = { trackId: c.trackId, ruleset: c.ruleset, creator: c.creator === true };
      }
      return msg;
    }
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
}

const POSE_FIELDS = 8;
const POSE_VERSION = 1;

/** [version, count, then 8 floats per pose] as float32: 3 poses = 104 bytes. */
export function encodePoses(poses: LivePose[]): ArrayBuffer {
  const a = new Float32Array(2 + poses.length * POSE_FIELDS);
  a[0] = POSE_VERSION;
  a[1] = poses.length;
  poses.forEach((p, i) => {
    a.set([p.t, p.x, p.y, p.z, p.yaw, p.speed, p.drift, p.progress], 2 + i * POSE_FIELDS);
  });
  return a.buffer;
}

export function decodePoses(buf: ArrayBuffer): LivePose[] | null {
  if (buf.byteLength % 4 !== 0 || buf.byteLength < 8 || buf.byteLength > MAX_FRAME_BYTES) return null;
  const a = new Float32Array(buf);
  const n = a[1]!;
  if (a[0] !== POSE_VERSION || !Number.isInteger(n) || a.length !== 2 + n * POSE_FIELDS) return null;
  const out: LivePose[] = [];
  for (let i = 0; i < n; i++) {
    const o = 2 + i * POSE_FIELDS;
    const v = Array.from(a.subarray(o, o + POSE_FIELDS));
    if (!v.every(Number.isFinite)) return null;
    const d = v[6]!;
    out.push({ t: v[0]!, x: v[1]!, y: v[2]!, z: v[3]!, yaw: v[4]!, speed: v[5]!, drift: d < -0.5 ? -1 : d > 0.5 ? 1 : 0, progress: v[7]! });
  }
  return out;
}
