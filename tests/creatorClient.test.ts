import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreatorClient, creatorKey, takeCreatorParam } from '../src/services/creator';

// The owner's device uploads a 3-lap run only when it beats the last accepted one,
// so normal play doesn't spam the server with slower runs.

const store = new Map<string, string>();
const RULES = 'r1';
/** a 3-lap run averaging this lap time */
const run = (lap: number) => [lap, lap, lap];

let fetch: ReturnType<typeof vi.fn>;
/** the server keeps the fastest total it has seen */
function serverKeepsBest() {
  let best: number | null = null;
  fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const { lapTimes } = JSON.parse(String(init?.body)) as { lapTimes: number[] };
    const totalMs = lapTimes.reduce((a, l) => a + l, 0);
    const stored = best === null || totalMs < best;
    if (stored) best = totalMs;
    return new Response(JSON.stringify({ stored, totalMs: best }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetch);
}

beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  serverKeepsBest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('creator run uploads', () => {
  it('uploads nothing without a creator key', async () => {
    expect(await new CreatorClient().offer('meadow', RULES, run(20_000), {})).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uploads only runs faster than the last accepted, per track and rules', async () => {
    takeCreatorParam(new URLSearchParams('creator=dev-creator-key-0000'));
    const c = new CreatorClient();
    expect(await c.offer('meadow', RULES, run(20_000), {})).toEqual({ totalMs: 60_000, stored: true });
    expect(await c.offer('meadow', RULES, run(21_000), {})).toBeNull();
    expect(await c.offer('meadow', RULES, run(20_000), {})).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await c.offer('meadow', RULES, run(19_500), {})).toEqual({ totalMs: 58_500, stored: true });
    // another track, or new rules, start fresh
    await c.offer('dune', RULES, run(25_000), {});
    await c.offer('meadow', 'r2', run(22_000), {});
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('sends the key with uploads', async () => {
    takeCreatorParam(new URLSearchParams('creator=dev-creator-key-0000'));
    await new CreatorClient().offer('meadow', RULES, run(20_000), {});
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)['x-creator-key']).toBe('dev-creator-key-0000');
  });

  it('?creator=off forgets the key', () => {
    takeCreatorParam(new URLSearchParams('creator=dev-creator-key-0000'));
    expect(creatorKey()).toBe('dev-creator-key-0000');
    takeCreatorParam(new URLSearchParams('creator=off'));
    expect(creatorKey()).toBeNull();
  });
});
