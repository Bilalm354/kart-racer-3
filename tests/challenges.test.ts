import { describe, expect, it } from 'vitest';
import { compareRows, rankBoard, type RankAttempt } from '../src/shared/challengeRank';
import {
  CHALLENGE_DAYS, CHALLENGE_LAPS, CHALLENGE_RATE_LIMITS, CODE_LETTERS, handleChallenges, normalizeCode, randomCode,
  type ChallengeView,
} from '../src/shared/challengesApi';
import { MemoryChallengeDb } from '../src/shared/challengesMemoryDb';
import { TRACK_RULES } from '../src/shared/trackRules';
import { verifyReplay, type VerifyReplay } from '../src/shared/verifyReplay';
import { runReplay } from '../src/sim/replay';
import { TRACKS } from '../src/track/tracks';
import { recordTimeTrial } from './timeTrial';

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const a = (player: string, totalMs: number, t: number, name = player): RankAttempt => ({ player, name, totalMs, createdAt: at(t) });

describe('challenge ranking', () => {
  it('orders by best 3-lap total, counting tries', () => {
    const board = rankBoard([a('x', 93_000, 1), a('y', 90_000, 2), a('x', 99_000, 3), a('z', 91_500, 4)]);
    expect(board.map((r) => r.player)).toEqual(['y', 'z', 'x']);
    expect(board[2]).toMatchObject({ totalMs: 93_000, tries: 2 });
  });

  it('a tied total goes to whoever set it first', () => {
    // y's 90.0 came before x's 90.0, even though x started first
    const board = rankBoard([a('x', 96_000, 1), a('y', 90_000, 2), a('x', 90_000, 3), a('y', 91_000, 4)]);
    expect(board.map((r) => r.player)).toEqual(['y', 'x']);
    expect(compareRows(board[0]!, board[0]!)).toBe(0);
  });

  it('shows the latest name a player used', () => {
    expect(rankBoard([a('x', 90_000, 1, 'Ada'), a('x', 91_000, 2, 'Ada L')])[0]!.name).toBe('Ada L');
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
const sum = (laps: number[]) => laps.reduce((x, y) => x + y, 0);
const trusting: VerifyReplay = (_, lapTimes, _r, opts) => ({
  ok: true, lapTimes, totalMs: sum(lapTimes), ghost: opts?.ghost ? { lapMs: sum(lapTimes), laps: lapTimes, interval: 0.05, data: [] } : undefined,
});
/** three lap times adding up to `totalMs` */
const split = (totalMs: number) => {
  const l = Math.floor(totalMs / 3);
  return [l, l, totalMs - 2 * l];
};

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
    attempt: (code: string, totalMs: number, name = 'Ada', deviceId = DEV_A, extra: object = {}, ip?: string) =>
      call('POST', '/api/challenges/attempt', { code, ruleset: RULESET, name, deviceId, lapTimes: split(totalMs), replay: { v: 3 }, ...extra }, ip),
    get: (code: string, deviceId?: string) => call('GET', `/api/challenges?c=${code}${deviceId ? `&d=${deviceId}` : ''}`),
  };
}

describe('/api/challenges', () => {
  it('creates a challenge with a code, open for 7 days on the current rules', async () => {
    const t = api();
    const { status, body } = await t.create();
    expect(status).toBe(201);
    expect(body).toMatchObject({ code: 'BCDF', trackId: meadow.id, ruleset: RULESET, creator: 'Ada', status: 'open', board: [], mine: [], leader: null });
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
    await t.attempt(code, 93_000);
    t.tick(1000);
    const res = await t.attempt(code, 90_000, 'Bo', DEV_B);
    expect(res.status).toBe(201);
    expect(res.body.board).toEqual([
      { name: 'Bo', totalMs: 90_000, tries: 1, you: true },
      { name: 'Ada', totalMs: 93_000, tries: 1, you: false },
    ]);
    expect(res.body.leader).toMatchObject({ name: 'Bo', totalMs: 90_000, ghost: { lapMs: 90_000 } });
    const seen = await t.get(code.toLowerCase(), DEV_A);
    expect(seen.body.mine).toEqual([93_000]);
    expect(seen.body.board.map((r) => r.you)).toEqual([false, true]);
    expect((await t.get(code)).body.board.every((r) => !r.you)).toBe(true);
  });

  it('a tied total goes to whoever set it first', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    await t.attempt(code, 96_000, 'Ada', DEV_A);
    t.tick(1000);
    await t.attempt(code, 90_000, 'Bo', DEV_B);
    t.tick(1000);
    const res = await t.attempt(code, 90_000, 'Ada', DEV_A);
    expect(res.body.board.map((r) => r.name)).toEqual(['Bo', 'Ada']);
  });

  it('has no cap on tries', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    for (let i = 0; i < 8; i++) expect((await t.attempt(code, 90_000 + i)).status).toBe(201);
    expect((await t.get(code, DEV_A)).body.mine).toHaveLength(8);
    expect((await t.get(code, DEV_A)).body.board[0]).toMatchObject({ totalMs: 90_000, tries: 8 });
    expect(t.db.rows.map((r) => r.attempt)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('closes challenges made before they were 3 laps', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    expect(t.db.challenges.get(code)!.laps).toBe(CHALLENGE_LAPS);
    t.db.challenges.get(code)!.laps = 1;
    expect((await t.get(code)).body.status).toBe('stale');
    expect((await t.attempt(code, 90_000)).status).toBe(409);
  });

  it('closes after 7 days', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    t.tick(CHALLENGE_DAYS * 24 * 3600 * 1000 - 1);
    expect((await t.attempt(code, 90_000)).status).toBe(201);
    t.tick(1);
    const late = await t.attempt(code, 89_000, 'Bo', DEV_B);
    expect(late.status).toBe(410);
    const board = await t.get(code);
    expect(board.body.status).toBe('expired');
    expect(board.body.board).toHaveLength(1);
  });

  it('is locked to its ruleset: old challenges close, old builds are told to reload', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    // a client from before a rules change
    expect((await t.attempt(code, 90_000, 'Ada', DEV_A, { ruleset: 'old00000' })).body.error).toMatch(/Reload/);
    // a client from before challenges were 3 laps sends one lap time
    expect((await t.attempt(code, 90_000, 'Ada', DEV_A, { lapTimes: undefined, lapMs: 30_000 })).body.error).toMatch(/Reload/);
    // a challenge made under rules the server no longer runs
    t.db.challenges.get(code)!.ruleset = 'old00000';
    const view = await t.get(code);
    expect(view.body).toMatchObject({ status: 'stale', ruleset: 'old00000', current: RULESET });
    const stale = await t.attempt(code, 90_000);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/older rules/);
    expect(t.db.rows).toHaveLength(0);
  });

  it('rejects implausible laps, huge replays and unknown codes', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    expect((await t.attempt(code, 3_000)).body.error).toMatch(/plausible/);
    expect((await t.attempt(code, 90_000, 'Ada', DEV_A, { lapTimes: [30_000.5, 30_000, 30_000] })).status).toBe(422);
    expect((await t.attempt(code, 90_000, 'Ada', DEV_A, { lapTimes: [45_000, 45_000] })).status).toBe(422);
    expect((await t.attempt(code, 90_000, 'Ada', DEV_A, { replay: { runs: Array(80_000).fill(1) } })).status).toBe(413);
    expect((await t.attempt('ZZZZ', 90_000)).status).toBe(404);
    expect((await t.get('ZZZZ')).status).toBe(404);
    expect((await t.get('nope!')).status).toBe(400);
  });

  it('rate-limits creates and attempts together by IP', async () => {
    const t = api();
    const code = (await t.create()).body.code;
    const max = CHALLENGE_RATE_LIMITS[0]!.max;
    for (let i = 1; i < max; i++) expect((await t.attempt(code, 90_000, 'Ada', `device-${String(i).padStart(16, '0')}`)).status).toBe(201);
    expect((await t.attempt(code, 90_000, 'Ada', 'device-zzzzzzzzzzzzzzzz')).status).toBe(429);
    expect((await t.attempt(code, 90_000, 'Ada', 'device-zzzzzzzzzzzzzzzz', {}, '5.6.7.8')).status).toBe(201);
  });

  it('without a database answers 503 with a reason', async () => {
    const res = await handleChallenges(new Request('https://x/api/challenges?c=BCDF'), null);
    expect(res.status).toBe(503);
  });
});

describe('/api/challenges/attempt re-simulates a 3-lap replay', () => {
  const run = recordTimeTrial(meadow, CHALLENGE_LAPS);
  const totalMs = sum(run.lapTimes);
  const real = (t: ReturnType<typeof api>, code: string, lapTimes: number[], replay: unknown) =>
    t.call('POST', '/api/challenges/attempt', { code, ruleset: RULESET, name: 'Ada', deviceId: DEV_A, lapTimes, replay });

  it('a whole race verifies, and the server records its whole-run ghost', async () => {
    expect(run.lapTimes).toHaveLength(3);
    const t = api(new MemoryChallengeDb(), verifyReplay);
    const code = (await t.create()).body.code;
    const res = await real(t, code, run.lapTimes, JSON.parse(JSON.stringify(run.replay)));
    expect(res.status).toBe(201);
    expect(res.body.mine).toEqual([totalMs]);
    const ghost = res.body.leader!.ghost as { lapMs: number; laps: number[]; data: number[] };
    expect(ghost.lapMs).toBe(totalMs);
    expect(ghost.laps).toEqual(run.lapTimes);
    // ~20 samples a second, 5 numbers each
    expect(ghost.data.length).toBeGreaterThan((totalMs / 1000) * 20 * 5 * 0.9);
    // the same ghost the game would have recorded from this run
    expect(JSON.parse(JSON.stringify(runReplay(meadow, run.replay, undefined, undefined, { laps: 3, ghost: true }).ghost))).toEqual(ghost);
  });

  it('an edited lap time is refused, and so are inputs that never finish the race', async () => {
    const t = api(new MemoryChallengeDb(), verifyReplay);
    const code = (await t.create()).body.code;
    const edited = await real(t, code, [run.lapTimes[0]! - 500, ...run.lapTimes.slice(1)], run.replay);
    expect(edited.status).toBe(422);
    expect(edited.body.error).toMatch(/reproduce/);
    const half = { ...run.replay, runs: run.replay.runs.slice(0, Math.floor(run.replay.runs.length / 6) * 3) };
    expect((await real(t, code, run.lapTimes, half)).body.error).toMatch(/finish/);
    expect(t.db.rows).toHaveLength(0);
  });
});
