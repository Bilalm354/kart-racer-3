import { describe, expect, it } from 'vitest';
import {
  decodeFrame,
  decodePoses,
  encodePoses,
  EMOTES,
  parseClientMsg,
  RECONNECT_GRACE_MS,
  ROOM_IDLE_MS,
  START_LEAD_MS,
  type ClientMsg,
  type LivePose,
} from '../src/shared/liveProtocol';
import { handle, isExpired, roomView, type RoomState } from '../src/shared/liveRoom';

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

function twoInLobby() {
  const h = host();
  h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: CREATE });
  h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
  return h;
}

function racing() {
  const h = twoInLobby();
  h.send('a', { t: 'ready', ready: true });
  h.send('b', { t: 'ready', ready: true });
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
    expect(h.state!.phase).toBe('countdown');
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

  it('starts a countdown when both are ready, then races', () => {
    const h = twoInLobby();
    h.send('a', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('lobby');
    h.send('b', { t: 'ready', ready: true });
    expect(h.state!.phase).toBe('countdown');
    expect(h.state!.goAt).toBe(h.now + START_LEAD_MS);
    h.tick(START_LEAD_MS + 1);
    h.send('a', { t: 'ping', c: 1 });
    expect(h.state!.phase).toBe('racing');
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
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'ready', ready: true });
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

  it('takes emotes by index, relays them and keeps nothing', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'emote', e: 0 }))).toEqual({ t: 'emote', e: 0 });
    expect(parseClientMsg(JSON.stringify({ t: 'emote', e: EMOTES.length }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'emote', e: 1.5 }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'emote', e: '<script>' }))).toBeNull();
    const h = twoInLobby();
    const before = JSON.stringify(h.state);
    const r = h.send('b', { t: 'emote', e: 2 });
    expect(r.persist).toBeFalsy();
    expect(r.broadcast).toBeFalsy();
    expect(r.reply).toBeUndefined();
    expect(JSON.stringify(h.state)).toBe(before);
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
    h.tick(START_LEAD_MS + 1);
  };

  it('either racer can pick the next track between races, not during one', () => {
    const h = racing();
    h.send('b', { t: 'course', tracks: [T('dune')] });
    expect(h.state!.trackId).toBe('meadow-loop');
    h.send('a', { t: 'finish', ms: 90_000 });
    h.send('b', { t: 'finish', ms: 91_000 });
    h.send('a', { t: 'ready', ready: true });
    h.send('b', { t: 'course', tracks: [T('dune')] });
    expect(h.state).toMatchObject({ trackId: 'dune', ruleset: 'r-dune', gp: null });
    // a new course needs both to say Ready again
    expect(h.state!.slots[0]!.ready).toBe(false);
  });

  it('a Grand Prix gives 10 / 7 / 5 / 3 by finishing order', () => {
    const h = host();
    h.send('a', { t: 'hello', name: 'Ann', token: TOK_A, create: { ...CREATE, gp: [T('meadow-loop'), T('dune')] } });
    h.send('b', { t: 'hello', name: 'Bo', token: TOK_B });
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    for (const c of ['a', 'b', 'c']) h.send(c, { t: 'ready', ready: true });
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
    h.send('a', { t: 'finish', ms: 80_000 });
    expect(h.state!.gp).toMatchObject({ points: [17, 10, 0, 0], raced: 2, index: 1 });
    // someone new takes the free seat: they start on 0 points; after the last race a new GP begins
    h.send('c', { t: 'hello', name: 'Cy', token: TOK_C });
    expect(h.state!.gp!.points).toEqual([17, 0, 0, 0]);
    h.send('a', { t: 'ready', ready: true });
    h.send('c', { t: 'ready', ready: true });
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
