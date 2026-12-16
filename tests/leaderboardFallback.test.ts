import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLeaderboard, ScoreRejected, type ScoreSubmit } from '../src/services/leaderboard';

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
