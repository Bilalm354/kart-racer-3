import { describe, expect, it } from 'vitest';
import { compareRows, rankBoard, type RankAttempt } from '../src/shared/challengeRank';
import {
  CHALLENGE_DAYS, CHALLENGE_RATE_LIMITS, CODE_LETTERS, handleChallenges, MAX_ATTEMPTS, normalizeCode, randomCode,
  type ChallengeView,
} from '../src/shared/challengesApi';
import { MemoryChallengeDb } from '../src/shared/challengesMemoryDb';
import { TRACK_RULES } from '../src/shared/trackRules';
import { verifyReplay, type VerifyReplay } from '../src/shared/verifyReplay';
import { runReplay } from '../src/sim/replay';
import { TRACKS } from '../src/track/tracks';
import { recordTimeTrial } from './timeTrial';

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const a = (player: string, lapMs: number, t: number, name = player): RankAttempt => ({ player, name, lapMs, createdAt: at(t) });

describe('challenge ranking', () => {
  it('orders by best single lap', () => {
    const board = rankBoard([a('x', 31_000, 1), a('y', 30_000, 2), a('x', 33_000, 3), a('z', 30_500, 4)]);
    expect(board.map((r) => r.player)).toEqual(['y', 'z', 'x']);
    expect(board[2]!.laps).toEqual([31_000, 33_000]);
  });

  it('a tied best lap goes to the second-best, then the third', () => {
    const second = rankBoard([a('x', 30_000, 1), a('x', 32_000, 2), a('y', 30_000, 3), a('y', 31_000, 4)]);
    expect(second.map((r) => r.player)).toEqual(['y', 'x']);
    const third = rankBoard([
      a('x', 30_000, 1), a('x', 31_000, 2), a('x', 35_000, 3),
      a('y', 30_000, 4), a('y', 31_000, 5), a('y', 34_000, 6),
    ]);
    expect(third.map((r) => r.player)).toEqual(['y', 'x']);
  });

  it('a missing lap counts as slower than any lap', () => {
    const board = rankBoard([a('x', 30_000, 1), a('y', 30_000, 2), a('y', 59_000, 3)]);
    expect(board.map((r) => r.player)).toEqual(['y', 'x']);
  });

  it('a full tie goes to whoever set their best lap first', () => {
    // y's 30.0 came before x's 30.0, even though x started first
    const board = rankBoard([a('x', 32_000, 1), a('y', 30_000, 2), a('x', 30_000, 3), a('y', 32_000, 4)]);
    expect(board.map((r) => r.player)).toEqual(['y', 'x']);
    expect(compareRows(board[0]!, board[0]!)).toBe(0);
  });

  it('shows the latest name a player used', () => {
    expect(rankBoard([a('x', 30_000, 1, 'Ada'), a('x', 31_000, 2, 'Ada L')])[0]!.name).toBe('Ada L');
  });
});

describe('challenge codes', () => {
  it('are 4 letters with no look-alikes, and typing is forgiving', () => {
    for (const bad of 'ILOU0158') expect(CODE_LETTERS).not.toContain(bad);
    for (let i = 0; i < 50; i++) expect(normalizeCode(randomCode())).not.toBeNull();
    expect(normalizeCode(' kqxt ')).toBe('KQXT');
    expect(normalizeCode('KQX')).toBeNull();
    expect(normalizeCode('KOXT')).toBeNull();
    expect(normalizeCode(42)).toBeNull();
  });
});

// ------------------------------------------------------------------ handler

const meadow = TRACKS[0]!;
const RULESET = TRACK_RULES[meadow.id]!.ruleset;
const DEV_A = 'device-aaaaaaaaaaaaaaaa';
const DEV_B = 'device-bbbbbbbbbbbbbbbb';
const T0 = Date.UTC(2026, 11, 14, 12);

// Unrelated cases skip the re-simulation (a real one is below).
const trusting: VerifyReplay = (_, lapTimes, _r, opts) => ({
  ok: true, lapTimes, totalMs: lapTimes[0]!, ghost: opts?.ghost ? { lapMs: lapTimes[0]!, interval: 0.05, data: [] } : undefined,
});

function api(db = new MemoryChallengeDb(), verify: VerifyReplay = trusting) {
  let now = T0;
  let codes = ['BCDF', 'GHJK', 'MNPQ', 'RSTV'];
  const call = async (method: string, path: string, body?: unknown, ip = '1.2.3.4') => {
    const res = await handleChallenges(
      new Request(`https://x${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'x-forwarded-for': ip } }),
      db,
      { salt: 'salt', verify, now: () => now, newCode: () => codes.shift() ?? randomCode() },
    );
    return { status: res.status, body: (await res.json()) as ChallengeView & { error?: string } };
  };
  return {
    db,
    call,
    tick: (ms: number) => (now += ms),
    setCodes: (c: string[]) => (codes = c),
    create: (name = 'Ada', deviceId = DEV_A, extra: object = {}) =>
      call('POST', '/api/challenges', { trackId: meadow.id, ruleset: RULESET, name, deviceId, ...extra }),
    attempt: (code: string, lapMs: number, name = 'Ada', deviceId = DEV_A, extra: object = {}, ip?: string) =>
      call('POST', '/api/challenges/attempt', { code, ruleset: RULESET, name, deviceId, lapMs, replay: { v: 3 }, ...extra }, ip),
    get: (code: string, deviceId?: string) => call('GET', `/api/challenges?c=${code}${deviceId ? `&d=${deviceId}` : ''}`),
  };
}

describe('/api/challenges', () => {
  it('creates a challenge with a code, open for 7 days on the current rules', async () => {
    const t = api();
    const { status, body } = await t.create();
    expect(status).toBe(201);
    expect(body).toMatchObject({ code: 'BCDF', trackId: meadow.id, ruleset: RULESET, creator: 'Ada', status: 'open', board: [], mine: [], leader: null, maxAttempts: 3 });
    expect(Date.parse(body.expiresAt) - Date.parse(body.createdAt)).toBe(CHALLENGE_DAYS * 24 * 3600 * 1000);
    expect(JSON.stringify([...t.db.challenges.values()])).not.toContain(DEV_A);
    expect(JSON.stringify([...t.db.challenges.values()])).not.toContain('1.2.3.4');
  });

  it('picks another code when one is taken', async () => {
    const t = api();
    await t.create();
    t.setCodes(['BCDF', 'BCDF', 'XYZB']);
    expect((await t.create('Bo', DEV_B)).body.code).toBe('XYZB');
  });

  it('refuses unknown tracks, old builds, bad names and missing device ids', async () => {
    const t = api();
    expect((await t.create('Ada', DEV_A, { trackId: 'moon' })).status).toBe(422);
    expect((await t.create('Ada', DEV_A, { ruleset: 'old00000' })).body.error).toMatch(/Reload/);
    expect((await t.create('<b>x</b>')).status).toBe(422);
    expect((await t.create('Ada', 'short')).status).toBe(422);
    expect((await t.call('POST', '/api/challenges', '{nope')).status).toBe(400);
    expect((await t.call('DELETE', '/api/challenges')).status).toBe(405);
  });

  it('ranks attempts on the board, marks yours and returns the leader ghost', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    await t.attempt(code, 31_000);
    t.tick(1000);
    const res = await t.attempt(code, 30_000, 'Bo', DEV_B);
    expect(res.status).toBe(201);
    expect(res.body.board).toEqual([
      { name: 'Bo', laps: [30_000], you: true },
      { name: 'Ada', laps: [31_000], you: false },
    ]);
    expect(res.body.leader).toMatchObject({ name: 'Bo', lapMs: 30_000, ghost: { lapMs: 30_000 } });
    const seen = await t.get(code.toLowerCase(), DEV_A);
    expect(seen.body.mine).toEqual([31_000]);
    expect(seen.body.board.map((r) => r.you)).toEqual([false, true]);
    expect((await t.get(code)).body.board.every((r) => !r.you)).toBe(true);
  });

  it('a tie on the best lap is broken by the second-best', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    await t.attempt(code, 30_000, 'Ada', DEV_A);
    await t.attempt(code, 30_000, 'Bo', DEV_B);
    await t.attempt(code, 33_000, 'Ada', DEV_A);
    const res = await t.attempt(code, 32_000, 'Bo', DEV_B);
    expect(res.body.board.map((r) => r.name)).toEqual(['Bo', 'Ada']);
  });

  it(`allows ${MAX_ATTEMPTS} attempts per device`, async () => {
    const t = api();
    const code = (await t.create()).body.code;
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect((await t.attempt(code, 30_000 + i)).status).toBe(201);
    const fourth = await t.attempt(code, 29_000);
    expect(fourth.status).toBe(409);
    expect(fourth.body.error).toMatch(/No attempts left/);
    expect((await t.get(code, DEV_A)).body.mine).toEqual([30_000, 30_001, 30_002]);
    // someone else still can
    expect((await t.attempt(code, 31_000, 'Bo', DEV_B)).status).toBe(201);
    expect(t.db.rows.map((r) => r.attempt)).toEqual([1, 2, 3, 1]);
  });

  it('closes after 7 days', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    t.tick(CHALLENGE_DAYS * 24 * 3600 * 1000 - 1);
    expect((await t.attempt(code, 30_000)).status).toBe(201);
    t.tick(1);
    const late = await t.attempt(code, 29_000, 'Bo', DEV_B);
    expect(late.status).toBe(410);
    const board = await t.get(code);
    expect(board.body.status).toBe('expired');
    expect(board.body.board).toHaveLength(1);
  });

  it('is locked to its ruleset: old challenges close, old builds are told to reload', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    // a client from before a rules change
    expect((await t.attempt(code, 30_000, 'Ada', DEV_A, { ruleset: 'old00000' })).body.error).toMatch(/Reload/);
    // a challenge made under rules the server no longer runs
    t.db.challenges.get(code)!.ruleset = 'old00000';
    const view = await t.get(code);
    expect(view.body).toMatchObject({ status: 'stale', ruleset: 'old00000', current: RULESET });
    const stale = await t.attempt(code, 30_000);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/older rules/);
    expect(t.db.rows).toHaveLength(0);
  });

  it('rejects implausible laps, huge replays and unknown codes', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    expect((await t.attempt(code, 1_000)).body.error).toMatch(/plausible/);
    expect((await t.attempt(code, 30_000.5)).status).toBe(422);
    expect((await t.attempt(code, 30_000, 'Ada', DEV_A, { replay: { runs: Array(30_000).fill(1) } })).status).toBe(413);
    expect((await t.attempt('ZZZZ', 30_000)).status).toBe(404);
    expect((await t.get('ZZZZ')).status).toBe(404);
    expect((await t.get('nope!')).status).toBe(400);
  });

  it('rate-limits creates and attempts together by IP', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    const max = CHALLENGE_RATE_LIMITS[0]!.max;
    for (let i = 1; i < max; i++) expect((await t.attempt(code, 30_000, 'Ada', `device-${String(i).padStart(16, '0')}`)).status).toBe(201);
    expect((await t.attempt(code, 30_000, 'Ada', 'device-zzzzzzzzzzzzzzzz')).status).toBe(429);
    expect((await t.attempt(code, 30_000, 'Ada', 'device-zzzzzzzzzzzzzzzz', {}, '5.6.7.8')).status).toBe(201);
  });

  it('without a database answers 503 with a reason', async () => {
    const res = await handleChallenges(new Request('https://x/api/challenges?c=BCDF'), null);
    expect(res.status).toBe(503);
  });
});

describe('/api/challenges/attempt re-simulates a 1-lap replay', () => {
  const run = recordTimeTrial(meadow, 1);
  const lapMs = run.lapTimes[0]!;

  it('a lap from a standing start verifies, and the server records its ghost', async () => {
    expect(run.lapTimes).toHaveLength(1);
    const t = api(new MemoryChallengeDb(), verifyReplay);
    const code = (await t.create()).body.code;
    const res = await t.attempt(code, lapMs, 'Ada', DEV_A, { replay: JSON.parse(JSON.stringify(run.replay)) });
    expect(res.status).toBe(201);
    const ghost = res.body.leader!.ghost as { lapMs: number; data: number[] };
    expect(ghost.lapMs).toBe(lapMs);
    // ~20 samples a second, 5 numbers each
    expect(ghost.data.length).toBeGreaterThan((lapMs / 1000) * 20 * 5 * 0.9);
    // the same ghost the game would have recorded from this run
    expect(JSON.parse(JSON.stringify(runReplay(meadow, run.replay, undefined, undefined, { laps: 1, ghost: true }).ghost))).toEqual(ghost);
  });

  it('an edited lap time is refused, and so are inputs that never finish the lap', async () => {
    const t = api(new MemoryChallengeDb(), verifyReplay);
    const code = (await t.create()).body.code;
    const edited = await t.attempt(code, lapMs - 500, 'Ada', DEV_A, { replay: run.replay });
    expect(edited.status).toBe(422);
    expect(edited.body.error).toMatch(/reproduce/);
    const half = { ...run.replay, runs: run.replay.runs.slice(0, Math.floor(run.replay.runs.length / 6) * 3) };
    expect((await t.attempt(code, lapMs, 'Ada', DEV_A, { replay: half })).body.error).toMatch(/finish/);
    expect(t.db.rows).toHaveLength(0);
  });
});
