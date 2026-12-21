import { afterEach, describe, expect, it } from 'vitest';
import { loadSettings } from '../src/services/storage';

const store = new Map<string, string>();
const fake = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
};

function withSaved(value: unknown) {
  store.clear();
  store.set('kart-racer:settings', JSON.stringify(value));
  (globalThis as { localStorage?: unknown }).localStorage = fake;
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('touch steering settings', () => {
  it('starts with sound off', () => {
    expect(loadSettings().muted).toBe(true);
  });

  it('defaults to the fixed stick', () => {
    expect(loadSettings().steerMode).toBe('fixed');
  });

  it('falls back to the fixed stick for a steering mode that no longer exists', () => {
    withSaved({ steerMode: 'dpad' });
    expect(loadSettings().steerMode).toBe('fixed');
    withSaved({ steerMode: 'floating' });
    expect(loadSettings().steerMode).toBe('floating');
  });
});

describe('saved ghosts and head-to-head', () => {
  const lap = (ms: number) => ({ lapMs: ms, interval: 0.05, data: [0, 0, 0, 0, 0] });

  it('keeps one ghost per friend (the faster) and the newest five', async () => {
    const { addSavedGhost, loadSavedGhosts } = await import('../src/services/storage');
    withSaved({});
    addSavedGhost('t', 'r', { name: 'Bo', lap: lap(30000), at: 1 });
    addSavedGhost('t', 'r', { name: 'bo', lap: lap(31000), at: 2 });
    expect(loadSavedGhosts('t', 'r').map((g) => g.lap.lapMs)).toEqual([30000]);
    addSavedGhost('t', 'r', { name: 'BO', lap: lap(29000), at: 3 });
    expect(loadSavedGhosts('t', 'r').map((g) => g.lap.lapMs)).toEqual([29000]);
    for (const n of ['A', 'B', 'C', 'D', 'E']) addSavedGhost('t', 'r', { name: n, lap: lap(40000), at: 4 });
    expect(loadSavedGhosts('t', 'r').map((g) => g.name)).toEqual(['E', 'D', 'C', 'B', 'A']);
    expect(loadSavedGhosts('t', 'other-ruleset')).toEqual([]);
  });

  it('counts wins and losses per friend, ignoring case', async () => {
    const { loadHeadToHead, recordHeadToHead } = await import('../src/services/storage');
    withSaved({});
    recordHeadToHead('Bo', true);
    recordHeadToHead('bo ', false);
    recordHeadToHead('BO', true);
    expect(loadHeadToHead('Bo')).toEqual({ w: 2, l: 1 });
    expect(loadHeadToHead('Cy')).toEqual({ w: 0, l: 0 });
  });
});

describe('kart looks', () => {
  it('starts plain with no number', () => {
    const s = loadSettings();
    expect(s.kartLivery).toBe('none');
    expect(s.kartNumber).toBeNull();
  });

  it('keeps a valid livery and number', () => {
    withSaved({ kartLivery: 'flames', kartNumber: 44 });
    const s = loadSettings();
    expect(s.kartLivery).toBe('flames');
    expect(s.kartNumber).toBe(44);
  });

  it('drops an unknown livery and an out-of-range number', () => {
    withSaved({ kartLivery: 'glitter', kartNumber: 120 });
    const s = loadSettings();
    expect(s.kartLivery).toBe('none');
    expect(s.kartNumber).toBeNull();
    withSaved({ kartNumber: 0 });
    expect(loadSettings().kartNumber).toBeNull();
  });

  it('name plate is off unless turned on', () => {
    expect(loadSettings().kartPlate).toBe(false);
    withSaved({ kartPlate: true });
    expect(loadSettings().kartPlate).toBe(true);
    withSaved({ kartPlate: 'yes' });
    expect(loadSettings().kartPlate).toBe(false);
  });
});

describe('BRAKE button', () => {
  it('is on by default', () => {
    expect(loadSettings().brakeButton).toBe(true);
  });

  it('is turned on once for players who had it off, then their choice stands', () => {
    withSaved({ brakeButton: false, played: true });
    expect(loadSettings().brakeButton).toBe(true);
    withSaved({ brakeButton: false, brakeOnce: true });
    expect(loadSettings().brakeButton).toBe(false);
  });
});

describe('maps', () => {
  it('are off by default', () => {
    const s = loadSettings();
    expect(s.trackMap).toBe(false);
    expect(s.satnav).toBe(false);
  });

  it('are turned off once for players who had them on, then their choice stands', () => {
    withSaved({ trackMap: true, satnav: true, played: true });
    expect(loadSettings().trackMap).toBe(false);
    expect(loadSettings().satnav).toBe(false);
    withSaved({ trackMap: true, satnav: true, mapsOnce: true });
    expect(loadSettings().trackMap).toBe(true);
    expect(loadSettings().satnav).toBe(true);
  });
});
