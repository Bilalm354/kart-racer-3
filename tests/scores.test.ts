import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCHEMA_STATEMENTS } from '../src/shared/schema';
import { computeRampageRules, computeTrackRules } from '../src/shared/computeTrackRules';
import { ALL_TRACKS, allTracksRuleset, cleanName, RAMPAGE_RUN_MS, rampageBoard, validateSubmission } from '../src/shared/scoreRules';
import { clientIp, handleScores, rankPoints, RATE_LIMITS, type Db, type ScoreRow } from '../src/shared/scoresApi';
import { RAMPAGE_RULES, TRACK_RULES } from '../src/shared/trackRules';
import type { VerifyRampage, VerifyReplay } from '../src/shared/verifyReplay';
import { TRACKS } from '../src/track/tracks';
import { recordRampage, recordTimeTrial } from './timeTrial';
import { dailyRule } from '../src/shared/dailyRules';
import { dailyId, dailyTrack, todayUtc } from '../src/track/daily';

const RULESET = TRACK_RULES['meadow-loop']!.ruleset;
const good = { trackId: 'meadow-loop', ruleset: RULESET, name: 'Ada', totalMs: 104_850, lapTimes: [36_050, 34_400, 34_400] };

describe('database schema', () => {
  it('the code and db/migrations/*.sql (in order) create the same table', () => {
    const norm = (t: string) => t.replace(/--.*$/gm, '').replace(/\s+/g, ' ').replace(/ ?([(),]) ?/g, '$1').replace(/ ?; ?/g, ';').replace(/;$/, '').trim().toLowerCase();
    const dir = new URL('../db/migrations/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const sql = norm(files.map((f) => norm(readFileSync(new URL(f, dir), 'utf8'))).join(';'));
    expect(sql).toBe(norm(SCHEMA_STATEMENTS.join(';')));
  });
});

describe('score rules', () => {
  it('generated track table is up to date (run scripts/gen-track-rules.ts)', () => {
    expect(TRACK_RULES).toEqual(computeTrackRules());
    expect(RAMPAGE_RULES).toEqual(computeRampageRules());
  });

  it('a real autopilot time is comfortably above the minimum lap', () => {
    // sim-lab: drifting autopilot laps Meadow Loop in ~29 s
    expect(TRACK_RULES['meadow-loop']!.minLapMs).toBeLessThan(25_000);
    expect(TRACK_RULES['meadow-loop']!.minLapMs).toBeGreaterThan(15_000);
  });

  it('accepts a normal time trial', () => {
    const v = validateSubmission(good);
    expect(v.ok && v.value.bestLapMs).toBe(34_400);
  });

  it.each([
    ['unknown track', { ...good, trackId: 'moon' }],
    ['prototype key as track', { ...good, trackId: '__proto__' }],
    ['empty name', { ...good, name: '   ' }],
    ['markup in name', { ...good, name: '<b>hi</b>' }],
    ['long name', { ...good, name: 'x'.repeat(17) }],
    ['wrong lap count', { ...good, lapTimes: [36_050, 34_400], totalMs: 70_450 }],
    ['impossible lap', { ...good, lapTimes: [1_000, 34_400, 34_400], totalMs: 69_800 }],
    ['total ≠ sum of laps', { ...good, totalMs: 90_000 }],
    ['fractional ms', { ...good, lapTimes: [36_050.5, 34_400, 34_400], totalMs: 104_850.5 }],
    ['replay for another track', { ...good, replay: { track: 'dune-canyon', runs: [] } }],
    ['huge replay', { ...good, replay: { track: 'meadow-loop', runs: Array(150_000).fill(1) } }],
    ['not an object', [good]],
  ])('rejects %s', (_, body) => {
    expect(validateSubmission(body).ok).toBe(false);
  });

  it('cleans names', () => {
    expect(cleanName('  Zoë   the_Great!! ')).toBe('Zoë the_Great');
  });
});

class FakeDb implements Db {
  rows: (ScoreRow & { trackId: string; ruleset: string; ai: string | null; ipHash: string; at: number; lapTimes: number[]; replay?: unknown })[] = [];
  async top(trackId: string, ruleset: string, ai: string, limit: number) {
    return this.rows
      .filter((r) => r.trackId === trackId && r.ruleset === ruleset && (r.mode !== 'bots' || r.ai === ai))
      .sort((a, b) => a.totalMs - b.totalMs)
      .slice(0, limit);
  }
  async topPoints(trackId: string, ruleset: string, limit: number) {
    return rankPoints(this.rows, trackId, ruleset, limit);
  }
  async countSince(ipHash: string, since: Date) {
    return this.rows.filter((r) => r.ipHash === ipHash && r.at > since.getTime()).length;
  }
  async insert(r: Parameters<Db['insert']>[0]) {
    this.rows.push({ ...r, id: this.rows.length + 1, createdAt: new Date().toISOString(), at: Date.now() });
  }
  async rename(trackId: string, ruleset: string, from: string, to: string, ipHash: string, replay: unknown) {
    for (const r of this.rows) {
      const same = r.ipHash === ipHash || JSON.stringify(r.replay) === JSON.stringify(replay);
      if (r.trackId === trackId && r.ruleset === ruleset && r.name === from && same) r.name = to;
    }
  }
  async run(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? { trackId: r.trackId, ruleset: r.ruleset, mode: r.mode, lapTimes: r.lapTimes, replay: r.replay } : null;
  }
}

const post = (body: unknown, ip = '1.2.3.4') =>
  new Request('https://x/api/scores', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': ip } });

// Unrelated handler cases skip the re-simulation (covered below and in replay.test.ts).
const trusting: VerifyReplay = (_, lapTimes) => ({ ok: true, lapTimes, totalMs: lapTimes.reduce((a, b) => a + b, 0) });
const withReplay = { ...good, replay: { v: 3, track: 'meadow-loop', ruleset: RULESET, hz: 60, startPress: null, runs: [1, 1, 0] } };
const handle = (req: Request, db: Db | null) => handleScores(req, db, 'salt', trusting);

describe('/api/scores re-simulates every replay', () => {
  const def = TRACKS[0]!;
  const run = recordTimeTrial(def);
  const real = (lapTimes: number[], replay: unknown = run.replay) =>
    post({ trackId: def.id, ruleset: TRACK_RULES[def.id]!.ruleset, name: 'Ada', lapTimes, totalMs: lapTimes.reduce((a, b) => a + b, 0), replay });

  it('stores a genuine time trial', async () => {
    const db = new FakeDb();
    expect((await handleScores(real(run.lapTimes), db)).status).toBe(201);
    expect(db.rows[0]!.lapTimes).toEqual(run.lapTimes);
  });

  it('serves a board time\'s whole run as a ghost, rebuilt from its replay', async () => {
    const db = new FakeDb();
    await handleScores(real(run.lapTimes), db);
    const res = await handleScores(new Request('https://x/api/scores?run=1'), db);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toMatch(/immutable/);
    const { ghost } = (await res.json()) as { ghost: { lapMs: number; laps: number[]; interval: number; data: number[] } };
    const total = run.lapTimes.reduce((a, b) => a + b, 0);
    expect(ghost.lapMs).toBe(total);
    expect(ghost.laps).toEqual(run.lapTimes);
    // 20 samples a second for the whole race, 5 numbers each
    expect(ghost.data.length / 5).toBeGreaterThan((total / 1000) * 20 - 2);
    expect((await handleScores(new Request('https://x/api/scores?run=2'), db)).status).toBe(404);
    expect((await handleScores(new Request('https://x/api/scores?run=abc'), db)).status).toBe(400);
    // a time from older rules has no ghost any more
    db.rows[0]!.ruleset = 'old00000';
    expect((await handleScores(new Request('https://x/api/scores?run=1'), db)).status).toBe(404);
    // only Time Trial runs have ghosts: a bot or online race doesn't re-run alone
    db.rows[0]!.ruleset = TRACK_RULES[def.id]!.ruleset;
    db.rows[0]!.mode = 'bots';
    expect((await handleScores(new Request('https://x/api/scores?run=1'), db)).status).toBe(404);
  });

  it('naming yourself after an auto-post renames that row instead of adding a second one', async () => {
    const db = new FakeDb();
    const named = (name: string, was?: string, ip = '1.2.3.4') =>
      post({ trackId: def.id, ruleset: TRACK_RULES[def.id]!.ruleset, name, lapTimes: run.lapTimes, totalMs: run.lapTimes.reduce((a, b) => a + b, 0), replay: run.replay, ...(was ? { was } : {}) }, ip);
    await handleScores(named('Racer 7851'), db);
    await handleScores(named('Racer 1111', undefined, '9.9.9.9'), db);
    expect((await handleScores(named('Test', 'Racer 7851', '5.5.5.5'), db)).status).toBe(201);
    // same replay from another IP still counts; someone else's Racer row stays theirs
    expect(db.rows.map((r) => r.name).sort()).toEqual(['Racer 1111', 'Test', 'Test']);
    // only made-up names can be taken over
    await handleScores(named('Bilal'), db);
    await handleScores(named('Thief', 'Bilal'), db);
    expect(db.rows.filter((r) => r.name === 'Bilal')).toHaveLength(1);
  });

  it('rejects an edited time, and a score with no replay, with a reason', async () => {
    const db = new FakeDb();
    const edited = await handleScores(real([run.lapTimes[0]! - 1000, ...run.lapTimes.slice(1)]), db);
    expect(edited.status).toBe(422);
    expect(((await edited.json()) as { error: string }).error).toMatch(/reproduce/);
    expect((await handleScores(post(good), db)).status).toBe(422);
    expect(db.rows).toHaveLength(0);
  });

  it('stores a genuine race against the bots, re-running the bots too', async () => {
    const bots = recordTimeTrial(def, def.laps, 1, 'medium');
    const body = { trackId: def.id, ruleset: TRACK_RULES[def.id]!.ruleset, name: 'Bea', lapTimes: bots.lapTimes, totalMs: bots.lapTimes.reduce((a, b) => a + b, 0), replay: bots.replay };
    const db = new FakeDb();
    // the same inputs without the bots (or against other bots) don't reproduce the race
    expect((await handleScores(post(body), db)).status).toBe(422);
    expect((await handleScores(post({ ...body, mode: 'bots', difficulty: 'easy' }), db)).status).toBe(422);
    expect((await handleScores(post({ ...body, mode: 'bots', difficulty: 'medium' }), db)).status).toBe(201);
    expect(db.rows[0]).toMatchObject({ mode: 'bots', ai: TRACK_RULES[def.id]!.ai });
  });
});

describe('/api/scores handler', () => {
  it('stores a valid time and lists it, never storing the raw IP', async () => {
    const db = new FakeDb();
    expect((await handle(post(withReplay), db)).status).toBe(201);
    expect(db.rows[0]!.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(db.rows)).not.toContain('1.2.3.4');
    const res = await handle(new Request('https://x/api/scores?track=meadow-loop'), db);
    const { entries } = (await res.json()) as { entries: ScoreRow[] };
    expect(entries.map((e) => e.name)).toEqual(['Ada']);
  });

  it('files times under the current ruleset: older ones are refused and not listed', async () => {
    const db = new FakeDb();
    const res = await handle(post({ ...withReplay, ruleset: 'old00000' }), db);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/updated/);
    db.rows.push({ mode: 'tt', ai: null, trackId: 'meadow-loop', ruleset: 'old00000', name: 'Old', totalMs: 90_000, bestLapMs: 30_000, lapTimes: [30_000, 30_000, 30_000], createdAt: '', ipHash: 'x', at: 0 });
    expect((await handle(post(withReplay), db)).status).toBe(201);
    const list = await handle(new Request('https://x/api/scores?track=meadow-loop'), db);
    expect(((await list.json()) as { entries: ScoreRow[] }).entries.map((e) => e.name)).toEqual(['Ada']);
  });

  it('one board: ranks totals from every mode, tags each row, drops bot races set against older bots', async () => {
    const db = new FakeDb();
    const row = (name: string, mode: 'tt' | 'bots' | 'online', totalMs: number, ai: string | null = null) =>
      db.rows.push({ mode, ai, trackId: 'meadow-loop', ruleset: RULESET, name, totalMs, bestLapMs: 30_000, lapTimes: [], createdAt: '', ipHash: 'x', at: 0 });
    row('Slow', 'tt', 99_000);
    row('Bot', 'bots', 93_000, TRACK_RULES['meadow-loop']!.ai);
    row('Net', 'online', 96_000);
    row('Stale', 'bots', 90_000, 'old00000');
    const list = await handle(new Request('https://x/api/scores?track=meadow-loop'), db);
    const { entries } = (await list.json()) as { entries: ScoreRow[] };
    expect(entries.map((e) => [e.name, e.mode])).toEqual([['Bot', 'bots'], ['Net', 'online'], ['Slow', 'tt']]);
  });

  it('checks a bot race has a difficulty and an online race a seat and 3 laps', async () => {
    const db = new FakeDb();
    expect((await handle(post({ ...withReplay, mode: 'bots' }), db)).status).toBe(422);
    expect((await handle(post({ ...withReplay, mode: 'bots', difficulty: 'insane' }), db)).status).toBe(422);
    expect((await handle(post({ ...withReplay, mode: 'online', slot: 2 }), db)).status).toBe(422);
    expect((await handle(post({ ...withReplay, mode: 'karaoke' }), db)).status).toBe(422);
    expect((await handle(post({ ...withReplay, mode: 'online', slot: 3, gridSize: 3 }), db)).status).toBe(422);
    expect((await handle(post({ ...withReplay, mode: 'online', slot: 1, gridSize: 5 }), db)).status).toBe(422);
    expect((await handle(post({ ...withReplay, mode: 'online', slot: 1 }), db)).status).toBe(201);
    expect(db.rows[0]).toMatchObject({ mode: 'online', slot: 1, gridSize: 2, ai: null });
    expect((await handle(post({ ...withReplay, mode: 'online', slot: 3, gridSize: 4 }), db)).status).toBe(201);
  });

  it('rejects implausible times with a reason', async () => {
    const res = await handle(post({ ...withReplay, totalMs: 1 }), new FakeDb());
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/plausible/);
  });

  it('rate-limits by IP', async () => {
    const db = new FakeDb();
    const max = RATE_LIMITS[0]!.max;
    for (let i = 0; i < max; i++) expect((await handle(post(withReplay), db)).status).toBe(201);
    expect((await handle(post(withReplay), db)).status).toBe(429);
    // someone else is unaffected
    expect((await handle(post(withReplay, '5.6.7.8'), db)).status).toBe(201);
  });

  it('without a database: listing says so quietly, posting answers 503', async () => {
    const res = await handle(new Request('https://x/api/scores?track=meadow-loop'), null);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ configured: false });
    expect((await handle(post(withReplay), null)).status).toBe(503);
  });

  it('rejects bad JSON, unknown tracks and other methods', async () => {
    const db = new FakeDb();
    expect((await handle(new Request('https://x/api/scores', { method: 'POST', body: '{nope' }), db)).status).toBe(400);
    expect((await handle(new Request('https://x/api/scores?track=moon'), db)).status).toBe(400);
    expect((await handle(new Request('https://x/api/scores', { method: 'DELETE' }), db)).status).toBe(405);
  });
});

describe('/api/scores All tracks board', () => {
  const runs = TRACKS.map((def) => ({ trackId: def.id, ...recordTimeTrial(def) }));
  const totals = runs.map((r) => r.lapTimes.reduce((a, b) => a + b, 0));
  const body = (over: Record<string, unknown> = {}) => ({
    trackId: ALL_TRACKS, ruleset: allTracksRuleset(), name: 'Ada', totalMs: totals.reduce((a, b) => a + b, 0),
    runs: runs.map((r) => ({ trackId: r.trackId, lapTimes: r.lapTimes, replay: r.replay })), ...over,
  });

  it('stores one total after re-simulating every track, and lists it', async () => {
    const db = new FakeDb();
    const res = await handleScores(post(body()), db);
    expect(res.status).toBe(201);
    expect(db.rows[0]!.trackId).toBe(ALL_TRACKS);
    expect(db.rows[0]!.lapTimes).toEqual(totals);
    const list = await handleScores(new Request(`https://x/api/scores?track=${ALL_TRACKS}`), db);
    expect(((await list.json()) as { entries: ScoreRow[] }).entries.map((e) => e.totalMs)).toEqual([totals.reduce((a, b) => a + b, 0)]);
  });

  it('refuses a missing track, runs out of order, an edited time or old rules', async () => {
    const db = new FakeDb();
    const b = body();
    expect((await handleScores(post({ ...b, runs: b.runs.slice(1) }), db)).status).toBe(422);
    expect((await handleScores(post({ ...b, runs: [...b.runs].reverse() }), db)).status).toBe(422);
    const edited = b.runs.map((r, i) => (i === 1 ? { ...r, lapTimes: [r.lapTimes[0]! - 500, ...r.lapTimes.slice(1)] } : r));
    const res = await handleScores(post({ ...b, runs: edited, totalMs: b.totalMs - 500 }), db);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/reproduce/);
    expect((await handleScores(post({ ...b, ruleset: 'old' }), db)).status).toBe(422);
    expect(db.rows).toHaveLength(0);
  });
});

describe('clientIp', () => {
  const req = (headers: Record<string, string>) => new Request('https://x/api/scores', { headers });

  it('prefers x-vercel-forwarded-for over x-real-ip and spoofed x-forwarded-for', () => {
    expect(
      clientIp(req({
        'x-forwarded-for': '9.9.9.9',
        'x-real-ip': '8.8.8.8',
        'x-vercel-forwarded-for': '1.2.3.4, 10.0.0.1',
      })),
    ).toBe('1.2.3.4');
  });

  it('falls back through x-real-ip, x-forwarded-for, then unknown', () => {
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '8.8.8.8' }))).toBe('8.8.8.8');
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9, 10.0.0.1' }))).toBe('9.9.9.9');
    expect(clientIp(req({ 'x-vercel-forwarded-for': '   ', 'x-real-ip': ' ' }))).toBe('unknown');
    expect(clientIp(req({}))).toBe('unknown');
  });
});

describe('/api/scores and daily tracks', () => {
  const date = todayUtc();
  const id = dailyId(date);
  const def = dailyTrack(date).def;
  const ruleset = dailyRule(id)!.ruleset;
  const run = recordTimeTrial(def);
  const body = (extra: Record<string, unknown> = {}) => ({
    trackId: id, ruleset, name: 'Ada', lapTimes: run.lapTimes, totalMs: run.lapTimes[0], replay: run.replay, ...extra,
  });

  it("today's daily: rebuilt from the date, its 1-lap run re-simulated and posted", async () => {
    expect(run.lapTimes).toHaveLength(1);
    const db = new FakeDb();
    expect((await handleScores(post(body()), db)).status).toBe(201);
    const res = await handleScores(new Request(`https://x/api/scores?track=${id}`), db);
    expect(((await res.json()) as { entries: ScoreRow[] }).entries.map((e) => e.name)).toEqual(['Ada']);
    // and its ghost comes back
    expect((await handleScores(new Request('https://x/api/scores?run=1'), db)).status).toBe(200);
  });

  it('refuses a tampered time, another mode, a wrong ruleset, and days ahead or before launch', async () => {
    const db = new FakeDb();
    expect((await handleScores(post(body({ lapTimes: [run.lapTimes[0]! - 500], totalMs: run.lapTimes[0]! - 500 })), db)).status).toBe(422);
    expect((await handle(post(body({ mode: 'bots', difficulty: 'easy' })), db)).status).toBe(422);
    expect((await handle(post(body({ ruleset: 'abc' })), db)).status).toBe(422);
    const ahead = dailyId(todayUtc(Date.now() + 2 * 86_400_000));
    expect((await handle(post(body({ trackId: ahead })), db)).status).toBe(422);
    expect((await handle(post(body({ trackId: 'daily-2020-01-01' })), db)).status).toBe(422);
    expect((await handle(new Request(`https://x/api/scores?track=${ahead}`), db)).status).toBe(400);
    expect(db.rows).toHaveLength(0);
  });
});

describe('/api/scores and Rampage', () => {
  const board = rampageBoard();
  const ruleset = RAMPAGE_RULES.scrapyard!.ruleset;
  const run = recordRampage();
  const body = (extra: Record<string, unknown> = {}) => ({ mode: 'rampage', trackId: board, ruleset, name: 'Ada', score: run.score, replay: run.replay, ...extra });
  const trustPoints: VerifyRampage = () => ({ ok: true });
  const board10 = (db: Db) => handleScores(new Request(`https://x/api/scores?track=${board}`), db).then(async (r) => ((await r.json()) as { entries: ScoreRow[] }).entries);

  it('re-simulates a run with every CPU kart and stores it only if the score matches', async () => {
    expect(run.score).toBeGreaterThan(0);
    const db = new FakeDb();
    expect((await handleScores(post(body({ score: run.score + 1 })), db)).status).toBe(422);
    expect(db.rows).toHaveLength(0);
    expect((await handleScores(post(body()), db)).status).toBe(201);
    expect(db.rows[0]).toMatchObject({ trackId: board, mode: 'rampage', score: run.score, totalMs: RAMPAGE_RUN_MS });
    expect((await board10(db))[0]).toMatchObject({ name: 'Ada', score: run.score });
  }, 60_000); // two whole runs with 128 karts

  it('ranks by most points (best per name, tie: earliest), apart from the time boards', async () => {
    const db = new FakeDb();
    const go = (name: string, score: number) => handleScores(post(body({ name, score })), db, 'salt', trusting, null, trustPoints);
    await go('Ada', 12);
    await go('Bo', 30);
    await go('Ada', 25);
    await go('Cy', 25);
    await go('Bo', 3);
    expect((await board10(db)).map((e) => [e.name, e.score])).toEqual([['Bo', 30], ['Ada', 25], ['Cy', 25]]);
    // the time boards never see them, and the bare track isn't a board
    await handle(post(withReplay), db);
    expect(((await (await handle(new Request('https://x/api/scores?track=meadow-loop'), db)).json()) as { entries: ScoreRow[] }).entries.map((e) => e.name)).toEqual(['Ada']);
    expect((await handle(new Request('https://x/api/scores?track=scrapyard'), db)).status).toBe(400);
  });

  it.each([
    ['an old ruleset', { ruleset: 'abc' }],
    ['no replay', { replay: undefined }],
    ['a replay of another track', { replay: { ...run.replay, track: 'meadow-loop' } }],
    ['no score', { score: 0 }],
    ['a silly score', { score: 5000 }],
    ['an unknown board', { trackId: 'rampage:moon' }],
  ])('refuses %s', async (_, extra) => {
    const db = new FakeDb();
    expect((await handleScores(post(body(extra)), db, 'salt', trusting, null, trustPoints)).status).toBe(422);
  });
});
