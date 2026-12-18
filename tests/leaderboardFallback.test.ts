import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLeaderboard, RECENT_POST_MS, ScoreRejected, withRecentPost, type ScoreSubmit } from '../src/services/leaderboard';

// The game must never break because of the leaderboard: whatever the server
// does, scores land on this device and the board still shows.

const store = new Map<string, string>();
const RULES = 'r1';
const run = (name: string, totalMs: number): ScoreSubmit => {
  const lap = Math.round(totalMs / 3);
  return { name, totalMs, bestLapMs: lap, lapTimes: [lap, lap, totalMs - 2 * lap], ruleset: RULES, mode: 'tt' };
};

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('leaderboard fallback', () => {
  it('uses the global board while the server answers', async () => {
    const entries = [{ name: 'Ada', totalMs: 60_000, bestLapMs: 20_000, createdAt: '2026-01-01' }];
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { entries })));
    const lb = createLeaderboard();
    expect(await lb.top('meadow', RULES)).toEqual(entries);
    expect(lb.kind).toBe('global');
  });

  it('falls back to this device when the server is not set up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { configured: false })));
    const lb = createLeaderboard();
    await lb.submit('meadow', run('Bo', 70_000));
    expect((await lb.top('meadow', RULES)).map((e) => e.name)).toEqual(['Bo']);
    expect(lb.kind).toBe('local');
    expect(lb.label).toBe('This device');
  });

  it('keeps the score on this device and stops calling a server that is down', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetch);
    const lb = createLeaderboard();
    await expect(lb.submit('meadow', run('Cy', 65_000))).resolves.toBeUndefined();
    expect(lb.kind).toBe('local');
    const calls = fetch.mock.calls.length;
    expect((await lb.top('meadow', RULES)).map((e) => e.name)).toEqual(['Cy']);
    expect(await lb.ghost('meadow', RULES, 1)).toBeNull();
    expect(fetch.mock.calls.length).toBe(calls);
  });

  it('falls back on a server error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(500, {})));
    const lb = createLeaderboard();
    await lb.submit('meadow', run('Di', 62_000));
    expect((await lb.top('meadow', RULES)).map((e) => e.name)).toEqual(['Di']);
  });

  it('shows a rejection, keeps the local score and keeps using the server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(400, { error: 'Pick another name' })));
    const lb = createLeaderboard();
    await expect(lb.submit('meadow', run('Ed', 61_000))).rejects.toBeInstanceOf(ScoreRejected);
    expect(lb.kind).toBe('global');
    expect(store.get(`kart-racer:lb:meadow:${RULES}`)).toContain('Ed');
  });

  it('refuses impossible times on this device', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { configured: false })));
    const lb = createLeaderboard();
    await expect(lb.submit('meadow', run('Fe', 5_000))).rejects.toThrow();
  });
});

// The CDN can serve a board up to ~70 s old: right after a post, this device
// asks past the cache and keeps its own new time on the board.
describe('board right after a post', () => {
  const urls: string[] = [];
  const old = [
    { mode: 'tt' as const, name: 'Bilal', totalMs: 34_667, bestLapMs: 34_667, createdAt: '2026-12-17T00:50:00Z' },
    { mode: 'tt' as const, name: 'Ada', totalMs: 34_000, bestLapMs: 34_000, createdAt: '2026-12-17T00:40:00Z' },
  ];
  const sorted = () => [...old].sort((a, b) => a.totalMs - b.totalMs);

  beforeEach(() => {
    urls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(url);
      return init?.method === 'POST' ? reply(201, { ok: true }) : reply(200, { entries: sorted() });
    }));
  });

  it('shows the new best even when the server answers with a cached board', async () => {
    const lb = createLeaderboard();
    await lb.top('daily-2026-12-17', RULES);
    expect(urls[0]).not.toContain('fresh=');
    await lb.submit('daily-2026-12-17', run('Bilal', 33_400));
    const top = await lb.top('daily-2026-12-17', RULES);
    expect(urls.at(-1)).toMatch(/&fresh=\d+$/);
    expect(top.map((e) => [e.name, e.totalMs])).toEqual([['Bilal', 33_400], ['Ada', 34_000]]);
  });

  it('a slower post never replaces a better board time', async () => {
    const lb = createLeaderboard();
    await lb.submit('daily-2026-12-17', run('Bilal', 36_000));
    const top = await lb.top('daily-2026-12-17', RULES);
    expect(top.find((e) => e.name === 'Bilal')?.totalMs).toBe(34_667);
  });

  it('only for a few minutes, and only on that track and ruleset', async () => {
    const lb = createLeaderboard();
    await lb.submit('daily-2026-12-17', run('Bilal', 33_400));
    expect((await lb.top('meadow', RULES)).find((e) => e.name === 'Bilal')?.totalMs).toBe(34_667);
    expect((await lb.top('daily-2026-12-17', 'other')).find((e) => e.name === 'Bilal')?.totalMs).toBe(34_667);
    expect(urls.at(-1)).not.toContain('fresh=');
    const later = Date.now() + RECENT_POST_MS + 1000;
    expect(withRecentPost(sorted(), { mode: 'tt', name: 'Bilal', totalMs: 33_400, bestLapMs: 33_400, at: Date.now() }, 10, later)).toEqual(sorted());
  });

  it('hides the auto name a named post took over, even from a cached board', () => {
    const cached = [
      { mode: 'tt' as const, name: 'Racer 7851', totalMs: 38_050, bestLapMs: 38_050, createdAt: '' },
      { mode: 'tt' as const, name: 'Ada', totalMs: 39_000, bestLapMs: 39_000, createdAt: '' },
    ];
    const out = withRecentPost(cached, { mode: 'tt', name: 'Test', totalMs: 38_050, bestLapMs: 38_050, at: Date.now(), was: 'Racer 7851' }, 10);
    expect(out.map((e) => e.name)).toEqual(['Test', 'Ada']);
  });
});

describe('Rampage boards on this device rank points', () => {
  it('most points first, and a recent post shows over a cached lower score', async () => {
    const lb = createLeaderboard();
    const pts = (name: string, score: number): ScoreSubmit => ({ name, score, totalMs: 90_000, bestLapMs: 90_000, lapTimes: [90_000], ruleset: RULES, mode: 'rampage' });
    await lb.local.submit('rampage:scrapyard', pts('Ada', 12));
    await lb.local.submit('rampage:scrapyard', pts('Bo', 30));
    await lb.local.submit('rampage:scrapyard', pts('Ada', 25));
    expect((await lb.local.top('rampage:scrapyard', RULES)).map((e) => [e.name, e.score])).toEqual([['Bo', 30], ['Ada', 25]]);
    const cached = [{ mode: 'rampage' as const, name: 'Bo', score: 30, totalMs: 90_000, bestLapMs: 90_000, createdAt: '2026-01-01T00:00:00Z' }, { mode: 'rampage' as const, name: 'Ada', score: 12, totalMs: 90_000, bestLapMs: 90_000, createdAt: '2026-01-01T00:00:00Z' }];
    const out = withRecentPost(cached, { mode: 'rampage', name: 'Ada', score: 40, totalMs: 90_000, bestLapMs: 90_000, at: Date.now() }, 10);
    expect(out.map((e) => [e.name, e.score])).toEqual([['Ada', 40], ['Bo', 30]]);
  });
});
