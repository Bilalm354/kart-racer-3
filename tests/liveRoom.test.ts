import { describe, expect, it } from 'vitest';
import {
  decodeFrame,
  decodePoses,
  encodePoses,
  liveRuleset,
  LIVE_LIVERIES,
  parseLook,
  roomSpeed,
  parseClientMsg,
  RECONNECT_GRACE_MS,
  ROOM_IDLE_MS,
  START_DELAY_MS,
  START_LEAD_MS,
  type ClientMsg,
  type LivePose,
} from '../src/shared/liveProtocol';
import { LIVERIES } from '../src/render/kartModel';
import { handle, isExpired, nextWake, pickerOf, roomView, settle, type RoomState } from '../src/shared/liveRoom';

const TOK_A = 'aaaaaaaaaaaaaaaa';
const TOK_B = 'bbbbbbbbbbbbbbbb';
const TOK_C = 'cccccccccccccccc';
const TOK_D = 'dddddddddddddddd';
const TOK_E = 'eeeeeeeeeeeeeeee';
const CREATE = { trackId: 'meadow-loop', ruleset: 'r1' };

/** A tiny host: state plus the slot each connection holds, like the DO keeps. */
function host() {
  let state: RoomState | null = null;
  let now = 1_000_000;
  const conns = new Map<string, number | null>();
  const api = {
    get state() { return state; },
    tick(ms: number) { now += ms; },
    get now() { return now; },
    send(conn: string, msg: ClientMsg) {
      if (!conns.has(conn)) conns.set(conn, null);
      const r = handle('KQXT', state, { type: 'msg', slot: conns.get(conn)!, msg }, now);
      state = r.state;
      if (r.bind !== undefined) conns.set(conn, r.bind);
      if (r.drop) conns.delete(conn);
      return r;
    },
    close(conn: string) {
      const r = handle('KQXT', state, { type: 'close', slot: conns.get(conn) ?? null }, now);
      conns.delete(conn);
      state = r.state;
      return r;
    },
    slot: (conn: string) => conns.get(conn),
  };
  return api;
}

/** Ann made the room and picked its track; Bo joined. */
function twoInLobby() {
  const h = host();
  h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: CREATE });
  h.send('a', { t: 'course', tracks: [CREATE] });
  h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
  return h;
}

/** The "Race starting" banner runs out (the host looks again then: here, a ping). */
function pull(h: ReturnType<typeof host>) {
  h.tick(START_DELAY_MS);
  h.send('a', { t: 'ping', c: 0 });
}

function racing() {
  const h = twoInLobby();
  h.send('a', { t: 'ready', ready: true });
  h.send('b', { t: 'ready', ready: true });
  pull(h);
  h.tick(START_LEAD_MS + 1);
  return h;
}

describe('live room', () => {
  it('creates, lets three more in, and turns the rest away', () => {
    const h = twoInLobby();
    expect(h.slot('a')).toBe(0);
    expect(h.slot('b')).toBe(1);
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    h.send('d', { t: 'hello', name: 'Di', token: TOK_D });
    expect([h.slot('c'), h.slot('d')]).toEqual([2, 3]);
    expect(h.send('e', { t: 'hello', name: 'Ed', token: TOK_E }).reply).toEqual({ t: 'error', error: 'full' });
    // a second create on the same code is refused
    expect(h.send('f', { t: 'hello', name: 'Fi', token: TOK_E, create: CREATE }).reply).toEqual({ t: 'error', error: 'taken' });
  });

  it('starts once everyone seated is ready, 2 to 4 of them', () => {
    const h = twoInLobby();
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('lobby');
    h.send('c', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('starting');
    pull(h);
    expect(h.state!.phase).toBe('countdown');
    h.tick(START_LEAD_MS + 1);
    h.send('a', { t: 'finish', ms: 61_000 });
    h.send('b', { t: 'finish', ms: 62_000 });
    expect(h.state!.phase).toBe('racing');
    h.send('c', { t: 'finish', ms: 60_000 });
    expect(h.state!.phase).toBe('done');
  });

  it('someone long gone from the lobby does not hold up the start', () => {
    const h = twoInLobby();
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    h.close('c');
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('lobby');
    h.tick(RECONNECT_GRACE_MS + 1);
    h.send('a', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('starting');
    expect(h.state!.slots[2]).toBeNull();
  });

  it('a room stored with 2 seats grows to 4', () => {
    const h = twoInLobby();
    h.state!.slots.length = 2;
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    expect(h.slot('c')).toBe(2);
    expect(h.state!.slots).toHaveLength(4);
  });

  it('a code nobody made is missing', () => {
    expect(host().send('a', { t: 'hello', name: 'Ann', token: TOK_A }).reply).toEqual({ t: 'error', error: 'missing' });
  });

  it('both ready: a 5 s banner, then the countdown, then racing', () => {
    const h = twoInLobby();
    h.send('a', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('lobby');
    h.send('b', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('starting');
    const startAt = h.now + START_DELAY_MS;
    expect(roomView(h.state!, 0)).toMatchObject({ startAt });
    expect(nextWake(h.state!, h.now)).toBe(startAt);
    h.tick(START_DELAY_MS - 1);
    h.send('a', { t: 'ping', c: 1 });
    expect(h.state!.phase).toBe('starting');
    h.tick(1);
    const r = h.send('a', { t: 'ping', c: 1 });
    expect(r.broadcast).toBe(true);
    expect(h.state!.phase).toBe('countdown');
    expect(h.state!.goAt).toBe(startAt + START_LEAD_MS);
    expect(nextWake(h.state!, h.now)).toBeNull();
    h.tick(START_LEAD_MS + 1);
    h.send('a', { t: 'ping', c: 1 });
    expect(h.state!.phase).toBe('racing');
  });

  it('anyone un-readying, leaving or arriving in the banner calls the start off', () => {
    const h = twoInLobby();
    const both = () => {
      h.send('a', { t: 'ready', ready: true });
      h.send('b', { t: 'ready', ready: true });
      expect(h.state!.phase).toBe('starting');
    };
    both();
    h.send('b', { t: 'ready', ready: false });
    expect(h.state).toMatchObject({ phase: 'lobby', startAt: null });
    both();
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    expect(h.state!.phase).toBe('lobby');
    h.send('c', { t: 'leave' });
    both();
    h.close('b');
    expect(h.state!.phase).toBe('lobby');
    pull(h);
    expect(h.state!.phase).toBe('lobby');
  });

  it('answers pings with the server clock', () => {
    const h = twoInLobby();
    expect(h.send('a', { t: 'ping', c: 42 }).reply).toEqual({ t: 'pong', c: 42, s: h.now });
  });

  it('is done when both finish, and a rematch starts a new race', () => {
    const h = racing();
    h.send('a', { t: 'finish', ms: 61_000 });
    expect(h.state!.phase).toBe('racing');
    h.send('b', { t: 'finish', ms: 60_500 });
    expect(h.state!.phase).toBe('done');
    expect(h.state!.slots.filter(Boolean).map((s) => s!.finishMs)).toEqual([61_000, 60_500]);
    const firstGo = h.state!.goAt;
    h.tick(5000);
    // Bo's pick now
    h.send('b', { t: 'course', tracks: [CREATE] });
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    pull(h);
    expect(h.state!.phase).toBe('countdown');
    expect(h.state!.goAt).not.toBe(firstGo);
    expect(h.state!.slots.every((s) => !s || s.finishMs === null)).toBe(true);
  });

  it('keeps a dropped racer’s seat for their token, and nobody else can take it mid-race', () => {
    const h = racing();
    h.close('b');
    expect(h.state!.slots[1]!.connected).toBe(false);
    expect(h.send('c', { t: 'hello', name: 'Cy', token: TOK_C }).reply?.t).toBe('error');
    h.send('b2', { t: 'hello', name: 'Bo', token: TOK_B });
    expect(h.slot('b2')).toBe(1);
    expect(h.state!.slots[1]!.connected).toBe(true);
  });

  it('a racer who drops out for good does not hold up the next race', () => {
    const h = racing();
    h.close('b');
    const back = h.now + RECONNECT_GRACE_MS + 1;
    // the room looks again when their time to come back is over
    expect(nextWake(h.state!, h.now)).toBe(back);
    h.tick(1000);
    h.send('a', { t: 'finish', ms: 60_000 });
    expect(h.state!.phase).toBe('racing');
    h.tick(RECONNECT_GRACE_MS);
    expect(settle(h.state!, h.now)).toBe(true);
    expect(h.state!.phase).toBe('done');
    expect(nextWake(h.state!, h.now)).toBeNull();
  });

  it('nobody home yet: a race waits for dropped racers, and never asks to be woken in the past', () => {
    const h = racing();
    h.close('b');
    h.tick(RECONNECT_GRACE_MS + 5000);
    expect(nextWake(h.state!, h.now)).toBeNull();
    h.send('b2', { t: 'hello', name: 'Bo', token: TOK_B });
    expect(h.state!.phase).toBe('racing');
    h.send('a', { t: 'finish', ms: 60_000 });
    expect(h.state!.phase).toBe('racing');
    h.send('b2', { t: 'finish', ms: 61_000 });
    expect(h.state!.phase).toBe('done');
  });

  it('a racer who quits counts as out, so the other finishing ends the race', () => {
    const h = racing();
    h.send('b', { t: 'leave' });
    h.send('a', { t: 'finish', ms: 60_000 });
    expect(h.state!.phase).toBe('done');
  });

  it('a seat left empty in the lobby can be taken after the grace time', () => {
    const h = twoInLobby();
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    h.send('d', { t: 'hello', name: 'Di', token: TOK_D });
    h.close('b');
    expect(h.send('e', { t: 'hello', name: 'Ed', token: TOK_E }).reply?.t).toBe('error');
    h.tick(RECONNECT_GRACE_MS + 1);
    h.send('e', { t: 'hello', name: 'Ed', token: TOK_E });
    expect(h.slot('e')).toBe(1);
  });

  it('closes when everyone leaves, and expires when idle', () => {
    const h = twoInLobby();
    expect(isExpired(h.state!, h.now + ROOM_IDLE_MS + 1)).toBe(true);
    h.send('a', { t: 'leave' });
    h.send('b', { t: 'leave' });
    expect(h.state).toBeNull();
  });

  it('a view hides the tokens', () => {
    const h = twoInLobby();
    expect(JSON.stringify(roomView(h.state!, 0))).not.toContain(TOK_A);
  });

  it('rejects malformed messages', () => {
    expect(parseClientMsg('nope')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'hello', name: 'x', token: 'short' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'hello', name: 'x', token: TOK_A, create: { trackId: '../x', ruleset: 'r' } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'finish', ms: -1 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'hello', name: '<b>Ann</b>!!', token: TOK_A }))).toEqual({ t: 'hello', name: 'bAnnb', token: TOK_A });
  });

});

describe('pose frames', () => {
  const pose = (t: number): LivePose => ({ t, x: 12.5, y: 0.25, z: -40.75, yaw: 1.5, speed: 22, drift: -1, progress: 310.5 });

  it('carry drift charge and boost, so the rival sparks and flames show', () => {
    const back = decodePoses(encodePoses([{ ...pose(1), driftLevel: 2, boostTime: 1.5, boostPower: 0.8, boostStrength: 1.4 }]))!;
    expect(back[0]!.driftLevel).toBe(2);
    expect(back[0]!.boostTime).toBeCloseTo(1.5);
    expect(back[0]!.boostPower).toBeCloseTo(0.8);
    expect(back[0]!.boostStrength).toBeCloseTo(1.4);
  });

  it('say which seat sent them, and reject a seat that cannot exist', () => {
    expect(decodeFrame(encodePoses([pose(1)], 3))!.seat).toBe(3);
    const v2 = new Float32Array([2, 1, 1, 2, 0, 3, 0.5, 20, -1, 100, 0, 0, 0, 1]).buffer;
    expect(decodeFrame(v2)!.seat).toBeNull();
    const bad = new Float32Array(encodePoses([pose(1)], 0));
    bad[2] = 7;
    expect(decodeFrame(bad.buffer)).toBeNull();
  });

  it('still read an older game\'s frames (no boost fields)', () => {
    const v1 = new Float32Array([1, 1, 2, 1, 0, 3, 0.5, 20, -1, 100]).buffer;
    const back = decodePoses(v1)!;
    expect(back[0]!.x).toBe(1);
    expect(back[0]!.drift).toBe(-1);
    expect(back[0]!.boostPower).toBeUndefined();
  });

  it('round-trip three poses in about 150 bytes', () => {
    const buf = encodePoses([pose(1), pose(1.05), pose(1.1)]);
    expect(buf.byteLength).toBeLessThan(160);
    const back = decodePoses(buf)!;
    expect(back).toHaveLength(3);
    expect(back[0]!.x).toBeCloseTo(12.5);
    expect(back[2]!.t).toBeCloseTo(1.1);
    expect(back[0]!.drift).toBe(-1);
  });

  it('reject junk', () => {
    expect(decodePoses(new ArrayBuffer(7))).toBeNull();
    expect(decodePoses(new Float32Array([9, 1, 0, 0, 0, 0, 0, 0, 0, 0]).buffer)).toBeNull();
    expect(decodePoses(new Float32Array([1, 2, 0, 0, 0, 0, 0, 0, 0, 0]).buffer)).toBeNull();
    expect(decodePoses(new Float32Array([1, 1, NaN, 0, 0, 0, 0, 0, 0, 0]).buffer)).toBeNull();
  });
});

describe('kart colours', () => {
  it('each seat keeps the colour its player picked, even the same one', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, color: 2, create: CREATE });
    h.send('b', { t: 'hello', name: 'Bo', token: TOK_B, color: 2 });
    const v = roomView(h.state!, 0);
    if (v.t !== 'room') throw new Error('not a room view');
    expect(v.slots.map((s) => s?.color)).toEqual([2, 2, undefined, undefined]);
  });

  it('an older game without a colour gets null; a bad colour is dropped', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: CREATE });
    const v = roomView(h.state!, 0);
    if (v.t !== 'room') throw new Error('not a room view');
    expect(v.slots[0]?.color).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'hello', name: 'X', token: TOK_C, color: 99 }))).not.toHaveProperty('color');
    expect(parseClientMsg(JSON.stringify({ t: 'hello', name: 'X', token: TOK_C, color: 3 }))).toMatchObject({ color: 3 });
  });
});

describe('changing track and live Grand Prix', () => {
  const T = (id: string) => ({ trackId: id, ruleset: `r-${id}` });
  const readyBoth = (h: ReturnType<typeof host>) => {
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    pull(h);
    h.tick(START_LEAD_MS + 1);
  };
  const view = (h: ReturnType<typeof host>, you = 0) => roomView(h.state!, you) as Extract<ReturnType<typeof roomView>, { t: 'room' }>;

  it('the pick rotates by seat; nobody can ready until it is made', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: CREATE });
    h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    expect(view(h)).toMatchObject({ picker: 0, picked: false });
    h.send('a', { t: 'ready', ready: true });
    expect(h.state!.slots[0]!.ready).toBe(false);
    // only the picker's pick counts
    h.send('b', { t: 'course', tracks: [T('dune')] });
    expect(view(h)).toMatchObject({ trackId: 'meadow-loop', picked: false });
    h.send('a', { t: 'course', tracks: [T('dune')] });
    expect(view(h)).toMatchObject({ trackId: 'dune', picked: true });
    for (const c of ['a', 'b', 'c']) h.send(c, { t: 'ready', ready: true });
    pull(h);
    // no picks mid-race
    h.send('a', { t: 'course', tracks: [T('alpine')] });
    expect(h.state!.trackId).toBe('dune');
    h.tick(START_LEAD_MS + 1);
    for (const c of ['a', 'b', 'c']) h.send(c, { t: 'finish', ms: 90_000 });
    // race 2: seat 2 (Bo) picks
    expect(view(h)).toMatchObject({ phase: 'done', picker: 1, picked: false });
    h.send('b', { t: 'course', tracks: [T('alpine')] });
    expect(view(h)).toMatchObject({ trackId: 'alpine', picked: true });
    // a new course needs everyone to say Ready again
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'course', tracks: [T('dune')] });
    expect(h.state!.slots[0]!.ready).toBe(false);
    // Cy is next; if Cy goes, the pick skips to the next seat with someone in it (round to Ann)
    for (const c of ['a', 'b', 'c']) h.send(c, { t: 'ready', ready: true });
    pull(h);
    h.tick(START_LEAD_MS + 1);
    for (const c of ['a', 'b', 'c']) h.send(c, { t: 'finish', ms: 90_000 });
    expect(view(h).picker).toBe(2);
    h.send('c', { t: 'leave' });
    expect(pickerOf(h.state!)).toBe(0);
  });

  it('a room made for a creator race or a Grand Prix comes picked', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: { ...CREATE, creator: true } });
    expect(view(h).picked).toBe(true);
  });

  it('a kart colour change reaches the room', () => {
    const h = twoInLobby();
    const r = h.send('b', { t: 'look', color: 7 });
    expect(r.broadcast).toBe(true);
    expect(view(h).slots[1]!.color).toBe(7);
    expect(parseClientMsg(JSON.stringify({ t: 'look', color: 99 }))).toBeNull();
  });

  it('says who is practising where, until the race starts', () => {
    const h = twoInLobby();
    h.send('b', { t: 'practice', map: 'alpine-pass' });
    expect(view(h).slots[1]!.practice).toBe('alpine-pass');
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    pull(h);
    expect(view(h).slots[1]!.practice).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'practice', map: '../x' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'practice', map: null }))).toEqual({ t: 'practice', map: null });
  });

  it('a Grand Prix gives 10 / 7 / 5 / 3 by finishing order', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: { ...CREATE, gp: [T('meadow-loop'), T('dune')] } });
    h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    for (const c of ['a', 'b', 'c']) h.send(c, { t: 'ready', ready: true });
    pull(h);
    h.tick(START_LEAD_MS + 1);
    h.send('a', { t: 'finish', ms: 95_000 });
    h.send('b', { t: 'finish', ms: 90_000 });
    h.send('c', { t: 'finish', ms: 93_000 });
    expect(h.state!.gp).toMatchObject({ points: [5, 10, 7, 0], raced: 1 });
  });

  it('a Grand Prix races each track in turn, 10 / 7 points, then starts over', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: { ...CREATE, gp: [T('meadow-loop'), T('dune')] } });
    h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
    readyBoth(h);
    expect(h.state).toMatchObject({ phase: 'countdown', trackId: 'meadow-loop' });
    h.send('a', { t: 'finish', ms: 95_000 });
    h.send('b', { t: 'finish', ms: 90_000 });
    expect(h.state!.gp).toMatchObject({ points: [7, 10, 0, 0], gained: [7, 10, 0, 0], raced: 1, index: 0 });
    // the results still show this race's track; the next starts on the next one
    expect(h.state!.trackId).toBe('meadow-loop');
    readyBoth(h);
    expect(h.state).toMatchObject({ trackId: 'dune', ruleset: 'r-dune' });
    h.send('b', { t: 'leave' });
    expect(h.state!.gp).toMatchObject({ points: [7, 10, 0, 0], raced: 1 });
    // no picks halfway through a Grand Prix
    h.send('a', { t: 'course', tracks: [T('alpine')] });
    expect(h.state!.trackId).toBe('dune');
    h.send('a', { t: 'finish', ms: 80_000 });
    expect(h.state!.gp).toMatchObject({ points: [17, 10, 0, 0], raced: 2, index: 1 });
    // someone new takes the free seat: they start on 0 points
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    expect(h.state!.gp!.points).toEqual([17, 0, 0, 0]);
    // the Grand Prix is over: the next seat round picks again (Cy, in the seat after Ann)
    expect(view(h)).toMatchObject({ picker: 1, picked: false });
    h.send('c', { t: 'course', tracks: [T('meadow-loop'), T('dune')] });
    h.send('a', { t: 'ready', ready: true });
    h.send('c', { t: 'ready', ready: true });
    pull(h);
    expect(h.state!.gp).toMatchObject({ index: 0, points: [0, 0, 0, 0], raced: 0 });
    expect(h.state!.trackId).toBe('meadow-loop');
  });

  it('checks course messages', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks: [] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks: [{ trackId: '../x', ruleset: 'r' }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks: Array(9).fill(T('dune')) }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks: [T('dune')] }))).toEqual({ t: 'course', tracks: [T('dune')] });
    // a Grand Prix needs 2+ tracks
    expect(parseClientMsg(JSON.stringify({ t: 'hello', name: 'A', token: TOK_A, create: { ...CREATE, gp: [T('dune')] } }))).toBeNull();
  });
});

describe('Easy rooms', () => {
  const view = (h: ReturnType<typeof host>, you = 0) => roomView(h.state!, you) as Extract<ReturnType<typeof roomView>, { t: 'room' }>;

  it('the picker sets Easy with the track; the view carries it in the ruleset', () => {
    const h = twoInLobby();
    expect(view(h)).toMatchObject({ speed: 'normal', ruleset: 'r1' });
    h.send('a', { t: 'ready', ready: true });
    h.send('a', { t: 'course', tracks: [CREATE], speed: 'easy' });
    expect(h.state!.speed).toBe('easy');
    expect(view(h)).toMatchObject({ speed: 'easy', ruleset: liveRuleset('r1', 'easy') });
    // everyone confirms the new course again
    expect(h.state!.slots[0]!.ready).toBe(false);
    // not the picker's: ignored
    h.send('b', { t: 'course', tracks: [CREATE] });
    expect(h.state!.speed).toBe('easy');
    // a pick without a class is normal again
    h.send('a', { t: 'course', tracks: [CREATE] });
    expect(view(h)).toMatchObject({ speed: 'normal', ruleset: 'r1' });
  });

  it('keeps Easy through a Grand Prix', () => {
    const h = twoInLobby();
    const T = (id: string) => ({ trackId: id, ruleset: `r-${id}` });
    h.send('a', { t: 'course', tracks: [T('meadow-loop'), T('dune')], speed: 'easy' });
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    pull(h);
    h.tick(START_LEAD_MS + 1);
    h.send('a', { t: 'finish', ms: 60_000 });
    h.send('b', { t: 'finish', ms: 61_000 });
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
    pull(h);
    expect(h.state!.trackId).toBe('dune');
    expect(view(h)).toMatchObject({ speed: 'easy', ruleset: 'r-dune_easy' });
  });

  it('checks the class in course messages', () => {
    const tracks = [CREATE];
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks, speed: 'easy' }))).toEqual({ t: 'course', tracks, speed: 'easy' });
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks, speed: 'normal' }))).toEqual({ t: 'course', tracks });
    expect(parseClientMsg(JSON.stringify({ t: 'course', tracks, speed: 'warp' }))).toBeNull();
  });

  it('a game refuses a class it does not know, and an older game sees a ruleset it lacks', () => {
    expect(roomSpeed({})).toBe('normal');
    expect(roomSpeed({ speed: 'easy' })).toBe('easy');
    expect(roomSpeed({ speed: 'warp' })).toBeNull();
    // an older game compares the view's ruleset to its own track ruleset: an Easy room differs, so it asks for a reload
    expect(liveRuleset('r1', 'easy')).not.toBe('r1');
    expect(liveRuleset('r1', 'normal')).toBe('r1');
    expect(liveRuleset('r1', undefined)).toBe('r1');
  });
});

describe('kart looks in the room', () => {
  const LOOK = { livery: 'flames' as const, number: 7, plate: 'ADA' };
  const view = (h: ReturnType<typeof host>, you = 0) => roomView(h.state!, you) as Extract<ReturnType<typeof roomView>, { t: 'room' }>;

  it('hello and look carry the livery, number and plate to every seat', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, color: 2, look: LOOK, create: CREATE });
    h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
    expect(view(h, 1).slots[0]).toMatchObject({ color: 2, look: LOOK });
    // an older game: no look
    expect(view(h, 0).slots[1]?.look).toBeNull();
    const r = h.send('a', { t: 'look', color: 2, look: { livery: 'stripes', number: null, plate: null } });
    expect(r.broadcast).toBe(true);
    expect(view(h, 1).slots[0]?.look).toEqual({ livery: 'stripes', number: null, plate: null });
    // the same again changes nothing
    expect(h.send('a', { t: 'look', color: 2, look: { livery: 'stripes', number: null, plate: null } }).broadcast).toBe(false);
    // an older game's look message (colour only) keeps the look
    h.send('a', { t: 'look', color: 4 });
    expect(view(h, 1).slots[0]).toMatchObject({ color: 4, look: { livery: 'stripes' } });
    // back after a drop with a new look
    h.close('a');
    h.send('a2', { t: 'hello', name: 'Ann', token: TOK_A, look: LOOK });
    expect(view(h, 1).slots[0]?.look).toEqual(LOOK);
  });

  it('checks looks like colours: unknown liveries, numbers out of range and odd plates are dropped', () => {
    const hello = (look: unknown) => parseClientMsg(JSON.stringify({ t: 'hello', name: 'X', token: TOK_C, look }));
    expect(hello(LOOK)).toMatchObject({ look: LOOK });
    expect(hello({ ...LOOK, livery: 'chequers' })).not.toHaveProperty('look');
    expect(hello({ ...LOOK, number: 100 })).not.toHaveProperty('look');
    expect(hello({ ...LOOK, number: 2.5 })).not.toHaveProperty('look');
    expect(hello({ ...LOOK, plate: 42 })).not.toHaveProperty('look');
    expect(hello('flames')).not.toHaveProperty('look');
    expect(parseLook({ ...LOOK, plate: '<b>A very long name indeed</b>' })).toEqual({ ...LOOK, plate: 'bA very long nam' });
    expect(parseLook({ livery: 'none', number: null })).toEqual({ livery: 'none', number: null, plate: null });
    expect(parseClientMsg(JSON.stringify({ t: 'look', color: 1, look: { livery: 'x' } }))).toEqual({ t: 'look', color: 1 });
    expect(parseClientMsg(JSON.stringify({ t: 'look', color: 1, look: LOOK }))).toEqual({ t: 'look', color: 1, look: LOOK });
  });

  it("the room's liveries are the game's", () => {
    expect([...LIVE_LIVERIES]).toEqual([...LIVERIES]);
  });
});
