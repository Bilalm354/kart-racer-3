/**
 * A live race room's rules as a pure state machine, so the Cloudflare
 * Durable Object (party/), the Node dev server (scripts/dev-live.ts) and the
 * tests all run the same logic. The host keeps the state (the DO in its
 * storage, so a hibernated room survives), remembers which slot each
 * connection holds, and does what `handle` returns.
 *
 * Poses never pass through here: the host relays them from one slot's
 * sockets to the other's as they come.
 */
import {
  LIVE_LAPS,
  LIVE_PLAYERS,
  ROOM_IDLE_MS,
  START_LEAD_MS,
  RECONNECT_GRACE_MS,
  type ClientMsg,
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
    s.phase = 'done';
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

/** Both seats taken, connected and ready: start a race. */
function maybeStart(s: RoomState, now: number): boolean {
  const all = s.slots.filter((x): x is Slot => !!x);
  if (all.length < LIVE_PLAYERS || !all.every((x) => x.connected && x.ready)) return false;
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
        slots: [seat(msg.name, msg.token, msg.color), null],
        touchedAt: now,
      };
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
      if (s.phase !== 'lobby' && s.phase !== 'done') return out({});
      x.ready = msg.ready;
      maybeStart(s, now);
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'finish': {
      if (s.phase !== 'racing' || x.finishMs !== null || x.left) return out({});
      x.finishMs = msg.ms;
      if (raceOver(s)) s.phase = 'done';
      return out({ state: s, broadcast: true, persist: true });
    }
    case 'leave': {
      if (s.phase === 'lobby' || s.phase === 'done') {
        s.slots[ev.slot!] = null;
        for (const o of s.slots) if (o) o.ready = false;
      } else {
        x.left = true;
        x.connected = false;
        if (raceOver(s)) s.phase = 'done';
      }
      const empty = s.slots.every((o) => !o);
      return { state: empty ? null : s, drop: true, broadcast: !empty, persist: true };
    }
  }
}
