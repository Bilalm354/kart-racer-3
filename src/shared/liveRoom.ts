/**
 * A live race room's rules as a pure state machine, so the Cloudflare
 * Durable Object (party/), the Node dev server (scripts/dev-live.ts) and the
 * tests all run the same logic. The host keeps the state (the DO in its
 * storage, so a hibernated room survives), remembers which slot each
 * connection holds, and does what `handle` returns.
 *
 * Poses never pass through here: the host relays them from each slot's
 * sockets to every other slot's as they come.
 */
import {
  LIVE_LAPS,
  LIVE_PLAYERS,
  MIN_LIVE_PLAYERS,
  ROOM_IDLE_MS,
  START_LEAD_MS,
  RECONNECT_GRACE_MS,
  LIVE_GP_POINTS,
  type ClientMsg,
  type CourseTrack,
  type LiveGp,
  type PublicSlot,
  type RoomPhase,
  type ServerMsg,
} from './liveProtocol.js';

export interface Slot extends PublicSlot {
  /** random secret the player's phone keeps, to get their seat back after a drop */
  token: string;
  /** when the socket last closed (ms) */
  droppedAt: number | null;
}

export interface RoomState {
  code: string;
  trackId: string;
  ruleset: string;
  laps: number;
  phase: RoomPhase;
  goAt: number | null;
  creator: boolean;
  /** absent in rooms stored before Grand Prix existed */
  gp?: LiveGp | null;
  slots: (Slot | null)[];
  touchedAt: number;
}

export type RoomEvent =
  | { type: 'msg'; slot: number | null; msg: ClientMsg }
  | { type: 'close'; slot: number | null };

export interface RoomResult {
  state: RoomState | null;
  /** send to this connection only */
  reply?: ServerMsg;
  /** this connection now holds this slot */
  bind?: number;
  /** close this connection (after the reply) */
  drop?: boolean;
  /** send every connected player a fresh `room` view */
  broadcast: boolean;
  /** state changed: store it */
  persist: boolean;
}

/** a race nobody finishes is called off after this */
const RACE_TIMEOUT_MS = 15 * 60 * 1000;

export function roomView(s: RoomState, you: number): ServerMsg {
  return {
    t: 'room',
    code: s.code,
    you,
    trackId: s.trackId,
    ruleset: s.ruleset,
    laps: s.laps,
    phase: s.phase,
    goAt: s.goAt,
    creator: s.creator,
    gp: s.gp ?? null,
    slots: s.slots.map((x) => (x ? { name: x.name, color: x.color ?? null, ready: x.ready, connected: x.connected, finishMs: x.finishMs, left: x.left } : null)),
  };
}

/** Countdown turns into racing once GO has passed; a race nobody finishes ends. */
export function settle(s: RoomState, now: number): boolean {
  if (s.phase === 'countdown' && s.goAt !== null && now >= s.goAt) {
    s.phase = 'racing';
    return true;
  }
  if (s.phase === 'racing' && s.goAt !== null && now - s.goAt > RACE_TIMEOUT_MS) {
    endRace(s);
    return true;
  }
  return false;
}

export function isExpired(s: RoomState, now: number): boolean {
  return now - s.touchedAt > ROOM_IDLE_MS;
}

const seat = (name: string, token: string, color: number | undefined): Slot => ({
  name, color: color ?? null, token, ready: false, connected: true, finishMs: null, left: false, droppedAt: null,
});

function raceOver(s: RoomState): boolean {
  return s.slots.every((x) => !x || x.left || x.finishMs !== null);
}

const zeros = () => Array.from({ length: LIVE_PLAYERS }, () => 0);
const newGp = (tracks: CourseTrack[]): LiveGp => ({ tracks, index: 0, points: zeros(), gained: zeros(), raced: 0 });

/** Rooms stored when they had 2 seats grow to today's count. */
function grow(s: RoomState) {
  while (s.slots.length < LIVE_PLAYERS) s.slots.push(null);
  if (s.gp) {
    while (s.gp.points.length < LIVE_PLAYERS) s.gp.points.push(0);
    while (s.gp.gained.length < LIVE_PLAYERS) s.gp.gained.push(0);
  }
}

/** Between races, a seat whose player has been gone past the grace period is given up. */
function clearGone(s: RoomState, now: number): boolean {
  if (s.phase !== 'lobby' && s.phase !== 'done') return false;
  let changed = false;
  s.slots.forEach((x, i) => {
    if (x && (x.left || (!x.connected && x.droppedAt !== null && now - x.droppedAt > RECONNECT_GRACE_MS))) {
      s.slots[i] = null;
      changed = true;
    }
  });
  return changed;
}

/** The race just ended: in a Grand Prix, hand out points (by reported time) and line up the next track. */
function endRace(s: RoomState) {
  s.phase = 'done';
  const gp = s.gp;
  if (!gp || gp.raced > gp.index) return;
  const order = s.slots
    .map((x, i) => ({ i, ms: x && !x.left ? x.finishMs : null }))
    .filter((r): r is { i: number; ms: number } => r.ms !== null)
    .sort((a, b) => a.ms - b.ms);
  gp.gained = s.slots.map(() => 0);
  order.forEach((r, place) => (gp.gained[r.i] = LIVE_GP_POINTS[place] ?? 0));
  gp.points = gp.points.map((p, i) => p + (gp.gained[i] ?? 0));
  gp.raced = gp.index + 1;
}

/** Set the track the next race is on. */
function setTrack(s: RoomState, t: CourseTrack) {
  s.trackId = t.trackId;
  s.ruleset = t.ruleset;
}

/** Two or more seated, all of them connected and ready: start a race. */
function maybeStart(s: RoomState, now: number): boolean {
  clearGone(s, now);
  const all = s.slots.filter((x): x is Slot => !!x);
  if (all.length < MIN_LIVE_PLAYERS || !all.every((x) => x.connected && x.ready)) return false;
  // Grand Prix: on to the next track, or a fresh Grand Prix after the last
  const gp = s.gp;
  if (gp && gp.raced > gp.index) {
    if (gp.index + 1 < gp.tracks.length) gp.index++;
    else s.gp = newGp(gp.tracks);
    setTrack(s, s.gp!.tracks[s.gp!.index]!);
  }
  s.phase = 'countdown';
  s.goAt = now + START_LEAD_MS;
  for (const x of all) {
    x.ready = false;
    x.finishMs = null;
    x.left = false;
  }
  return true;
}

export function handle(code: string, state: RoomState | null, ev: RoomEvent, now: number): RoomResult {
  const s = state;
  if (s) grow(s);
  const settled = s ? settle(s, now) : false;
  const out = (r: Partial<RoomResult>): RoomResult => {
    const persist = r.persist ?? settled;
    if (persist && r.state) r.state.touchedAt = now;
    return { state: s, broadcast: settled, ...r, persist };
  };

  if (ev.type === 'close') {
    const x = s && ev.slot !== null ? s.slots[ev.slot] : null;
    if (!s || !x) return out({});
    x.connected = false;
    x.droppedAt = now;
    if (s.phase === 'lobby' || s.phase === 'done') x.ready = false;
    return out({ state: s, broadcast: true, persist: true });
  }

  const msg = ev.msg;
  if (msg.t === 'ping') return out({ reply: { t: 'pong', c: msg.c, s: now } });

  if (msg.t === 'hello') {
    if (ev.slot !== null) return out({ reply: { t: 'error', error: 'bad' } });
    if (!s) {
      if (!msg.create) return out({ reply: { t: 'error', error: 'missing' }, drop: true });
      const fresh: RoomState = {
        code,
        trackId: msg.create.trackId,
        ruleset: msg.create.ruleset,
        laps: LIVE_LAPS,
        phase: 'lobby',
        goAt: null,
        creator: !!msg.create.creator,
        gp: msg.create.gp ? newGp(msg.create.gp) : null,
        slots: [seat(msg.name, msg.token, msg.color), ...Array.from({ length: LIVE_PLAYERS - 1 }, () => null)],
        touchedAt: now,
      };
      if (fresh.gp) setTrack(fresh, fresh.gp.tracks[0]!);
      return { state: fresh, bind: 0, broadcast: true, persist: true };
    }
    // back after a drop (or a retried create): same seat
    const mine = s.slots.findIndex((x) => x?.token === msg.token);
    if (mine >= 0) {
      const x = s.slots[mine]!;
      x.connected = true;
      x.droppedAt = null;
      x.name = msg.name;
      x.color = msg.color ?? x.color ?? null;
      return out({ state: s, bind: mine, broadcast: true, persist: true });
    }
    if (msg.create) return out({ reply: { t: 'error', error: 'taken' }, drop: true });
    // a seat is free between races: an empty one, or one whose player is long gone
    if (s.phase === 'lobby' || s.phase === 'done') {
      const free = s.slots.findIndex(
        (x) => !x || x.left || (!x.connected && x.droppedAt !== null && now - x.droppedAt > RECONNECT_GRACE_MS),
      );
      if (free >= 0) {
        s.slots[free] = seat(msg.name, msg.token, msg.color);
        // a new racer doesn't inherit the Grand Prix points of whoever sat here
        if (s.gp) s.gp.points[free] = 0;
        if (s.phase === 'done') s.phase = 'lobby';
        return out({ state: s, bind: free, broadcast: true, persist: true });
      }
    }
    return out({ reply: { t: 'error', error: 'full' }, drop: true });
  }

  // everything else needs a seat
  const x = s && ev.slot !== null ? s.slots[ev.slot] : null;
  if (!s || !x) return out({ reply: { t: 'error', error: 'bad' } });

  switch (msg.t) {
    // relayed by the host, never kept
    case 'replay':
    case 'emote':
      return out({});
    case 'ready': {
      if (s.phase !== 'lobby' && s.phase !== 'done') return out({});
      x.ready = msg.ready;
      maybeStart(s, now);
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'course': {
      // between races only; everyone confirms the new course with Ready again
      if (s.phase !== 'lobby' && s.phase !== 'done') return out({});
      setTrack(s, msg.tracks[0]!);
      s.gp = msg.tracks.length > 1 ? newGp(msg.tracks) : null;
      for (const o of s.slots) if (o) o.ready = false;
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'finish': {
      if (s.phase !== 'racing' || x.finishMs !== null || x.left) return out({});
      x.finishMs = msg.ms;
      if (raceOver(s)) endRace(s);
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'leave': {
      if (s.phase === 'lobby' || s.phase === 'done') {
        s.slots[ev.slot!] = null;
        for (const o of s.slots) if (o) o.ready = false;
      } else {
        x.left = true;
        x.connected = false;
        if (raceOver(s)) endRace(s);
      }
      const empty = s.slots.every((o) => !o);
      return { state: empty ? null : s, drop: true, broadcast: !empty, persist: true };
    }
  }
}
