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
  liveRuleset,
  LIVE_LAPS,
  LIVE_PLAYERS,
  MIN_LIVE_PLAYERS,
  ROOM_IDLE_MS,
  START_DELAY_MS,
  START_LEAD_MS,
  RECONNECT_GRACE_MS,
  LIVE_GP_POINTS,
  type ClientMsg,
  type CourseTrack,
  type LiveGp,
  type LiveLook,
  type LiveSpeed,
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
  /** the speed class every seat races (absent = normal, as in older rooms) */
  speed?: LiveSpeed;
  /** absent in rooms stored before Grand Prix existed */
  gp?: LiveGp | null;
  /** whose pick the next track is (see pickerOf); absent in rooms stored before picks rotated */
  picker?: number;
  /** the next track is picked (absent = yes, as in older rooms) */
  picked?: boolean;
  /** phase 'starting': when the race begins */
  startAt?: number | null;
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
    ruleset: liveRuleset(s.ruleset, s.speed),
    speed: s.speed ?? 'normal',
    laps: s.laps,
    phase: s.phase,
    goAt: s.goAt,
    creator: s.creator,
    gp: s.gp ?? null,
    picker: pickerOf(s),
    picked: isPicked(s),
    startAt: s.phase === 'starting' ? s.startAt ?? null : null,
    slots: s.slots.map((x) => (x ? {
      name: x.name, color: x.color ?? null, look: x.look ?? null, ready: x.ready, connected: x.connected, finishMs: x.finishMs, left: x.left, practice: x.practice ?? null,
    } : null)),
  };
}

/** Between races: the lobby, the results, or the few seconds before a start. */
const between = (s: RoomState) => s.phase === 'lobby' || s.phase === 'done' || s.phase === 'starting';

const isPicked = (s: RoomState) => s.picked !== false;

/** Halfway through a Grand Prix the tracks are set: no picks until it ends. */
const midGp = (s: RoomState) => !!s.gp && s.gp.raced > 0 && s.gp.raced < s.gp.tracks.length;

/** The seat whose pick the next track is: `picker`, or the next seat round with someone in it. */
export function pickerOf(s: RoomState): number {
  const n = s.slots.length;
  const base = s.picker ?? 0;
  for (let k = 0; k < n; k++) {
    const i = (base + k) % n;
    const x = s.slots[i];
    if (x && !x.left) return i;
  }
  return 0;
}

/** When the host must look at the room again without a message: the end of a 'starting' banner, or a dropped racer's time to come back. */
export function nextWake(s: RoomState, now: number): number | null {
  if (s.phase === 'starting') return s.startAt ?? null;
  if (s.phase !== 'racing') return null;
  const ends = s.slots
    .filter((x): x is Slot => !!x && !x.left && !x.connected && x.finishMs === null && x.droppedAt !== null)
    .map((x) => x.droppedAt! + RECONNECT_GRACE_MS + 1)
    .filter((t) => t > now);
  return ends.length ? Math.min(...ends) : null;
}

/** Starting turns into the countdown at startAt; countdown into racing once GO has passed; a race ends once nobody is left to wait for. */
export function settle(s: RoomState, now: number): boolean {
  if (s.phase === 'starting' && (s.startAt == null || now >= s.startAt)) {
    launch(s, s.startAt ?? now);
    if (now >= s.goAt!) s.phase = 'racing';
    return true;
  }
  if (s.phase === 'countdown' && s.goAt !== null && now >= s.goAt) {
    s.phase = 'racing';
    return true;
  }
  if (s.phase === 'racing' && ((s.goAt !== null && now - s.goAt > RACE_TIMEOUT_MS) || raceOver(s, now))) {
    endRace(s);
    return true;
  }
  return false;
}

export function isExpired(s: RoomState, now: number): boolean {
  return now - s.touchedAt > ROOM_IDLE_MS;
}

const seat = (name: string, token: string, color: number | undefined, look: LiveLook | undefined): Slot => ({
  name, color: color ?? null, look: look ?? null, token, ready: false, connected: true, finishMs: null, left: false, droppedAt: null,
});

/** A dropped racer has had their time to come back. */
const longGone = (x: Slot, now: number) => !x.connected && x.droppedAt !== null && now - x.droppedAt > RECONNECT_GRACE_MS;

/** Everyone is home, has left, or (once somebody is home) dropped out for good: a lost phone doesn't hold up the next race. */
function raceOver(s: RoomState, now: number): boolean {
  const home = s.slots.some((x) => x && !x.left && x.finishMs !== null);
  return s.slots.every((x) => !x || x.left || x.finishMs !== null || (home && longGone(x, now)));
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
    if (x && (x.left || longGone(x, now))) {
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
  if (!gp || gp.raced > gp.index) {
    nextPick(s);
    return;
  }
  const order = s.slots
    .map((x, i) => ({ i, ms: x && !x.left ? x.finishMs : null }))
    .filter((r): r is { i: number; ms: number } => r.ms !== null)
    .sort((a, b) => a.ms - b.ms);
  gp.gained = s.slots.map(() => 0);
  order.forEach((r, place) => (gp.gained[r.i] = LIVE_GP_POINTS[place] ?? 0));
  gp.points = gp.points.map((p, i) => p + (gp.gained[i] ?? 0));
  gp.raced = gp.index + 1;
  nextPick(s);
}

/** After a single race, or the last of a Grand Prix: the next seat round picks the next track. */
function nextPick(s: RoomState) {
  if (s.gp && s.gp.raced < s.gp.tracks.length) return;
  s.picker = (pickerOf(s) + 1) % s.slots.length;
  s.picked = false;
}

/** Set the track the next race is on. */
function setTrack(s: RoomState, t: CourseTrack) {
  s.trackId = t.trackId;
  s.ruleset = t.ruleset;
}

/** Two or more seated, all of them connected and ready, the track picked: the "Race starting" banner. */
function maybeStart(s: RoomState, now: number): boolean {
  clearGone(s, now);
  if (s.phase === 'starting' || !isPicked(s)) return false;
  const all = s.slots.filter((x): x is Slot => !!x);
  if (all.length < MIN_LIVE_PLAYERS || !all.every((x) => x.connected && x.ready)) return false;
  s.phase = 'starting';
  s.startAt = now + START_DELAY_MS;
  return true;
}

/** Someone un-readied, left or arrived during the banner: back to the lobby. */
function cancelStart(s: RoomState) {
  if (s.phase !== 'starting') return;
  s.phase = 'lobby';
  s.startAt = null;
}

/** The banner ran out: everyone to the grid, GO in START_LEAD_MS. */
function launch(s: RoomState, at: number) {
  // Grand Prix: on to the next track, or a fresh Grand Prix after the last
  const gp = s.gp;
  if (gp && gp.raced > gp.index) {
    if (gp.index + 1 < gp.tracks.length) gp.index++;
    else s.gp = newGp(gp.tracks);
    setTrack(s, s.gp!.tracks[s.gp!.index]!);
  }
  s.phase = 'countdown';
  s.startAt = null;
  s.goAt = at + START_LEAD_MS;
  for (const x of s.slots) {
    if (!x) continue;
    x.ready = false;
    x.finishMs = null;
    x.left = false;
    x.practice = null;
  }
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
    x.practice = null;
    if (between(s)) {
      x.ready = false;
      cancelStart(s);
    }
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
        picker: 0,
        // a room made for a creator race or a Grand Prix comes with its course; otherwise the creator picks first
        picked: !!msg.create.creator || !!msg.create.gp,
        startAt: null,
        slots: [seat(msg.name, msg.token, msg.color, msg.look), ...Array.from({ length: LIVE_PLAYERS - 1 }, () => null)],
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
      x.look = msg.look ?? x.look ?? null;
      return out({ state: s, bind: mine, broadcast: true, persist: true });
    }
    if (msg.create) return out({ reply: { t: 'error', error: 'taken' }, drop: true });
    // a seat is free between races: an empty one, or one whose player is long gone
    if (between(s)) {
      const free = s.slots.findIndex(
        (x) => !x || x.left || longGone(x, now),
      );
      if (free >= 0) {
        s.slots[free] = seat(msg.name, msg.token, msg.color, msg.look);
        // a new racer doesn't inherit the Grand Prix points of whoever sat here
        if (s.gp) s.gp.points[free] = 0;
        // a newcomer isn't ready yet: a start counting down waits for them
        cancelStart(s);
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
      return out({});
    case 'ready': {
      if (!between(s)) return out({});
      // nobody can ready until the next track is picked
      if (msg.ready && !isPicked(s)) return out({});
      x.ready = msg.ready;
      if (!msg.ready) cancelStart(s);
      maybeStart(s, now);
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'course': {
      // between races, from the seat whose pick it is, never halfway through a Grand Prix;
      // everyone confirms the new course with Ready again
      if (!between(s) || ev.slot !== pickerOf(s) || midGp(s)) return out({});
      setTrack(s, msg.tracks[0]!);
      s.gp = msg.tracks.length > 1 ? newGp(msg.tracks) : null;
      s.speed = msg.speed ?? 'normal';
      s.picked = true;
      cancelStart(s);
      for (const o of s.slots) if (o) o.ready = false;
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'look': {
      // an older game says only the colour: its look stays as it was
      const look = msg.look ?? x.look ?? null;
      if (x.color === msg.color && JSON.stringify(x.look ?? null) === JSON.stringify(look)) return out({});
      x.color = msg.color;
      x.look = look;
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'practice': {
      if (!between(s) || (x.practice ?? null) === msg.map) return out({});
      x.practice = msg.map;
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'finish': {
      if (s.phase !== 'racing' || x.finishMs !== null || x.left) return out({});
      x.finishMs = msg.ms;
      if (raceOver(s, now)) endRace(s);
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'leave': {
      if (between(s)) {
        s.slots[ev.slot!] = null;
        for (const o of s.slots) if (o) o.ready = false;
        cancelStart(s);
      } else {
        x.left = true;
        x.connected = false;
        if (raceOver(s, now)) endRace(s);
      }
      const empty = s.slots.every((o) => !o);
      return { state: empty ? null : s, drop: true, broadcast: !empty, persist: true };
    }
  }
}
