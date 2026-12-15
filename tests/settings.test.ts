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
  it('defaults to the fixed stick', () => {
    expect(loadSettings().steerMode).toBe('fixed');
  });

  it('moves settings from before the size option to the fixed stick once', () => {
    withSaved({ steerMode: 'floating', stickSize: 'medium' });
    const s = loadSettings();
    expect(s.steerMode).toBe('fixed');
    expect('stickSize' in s).toBe(false);
  });

  it('keeps arrows, and a floating stick picked after the change', () => {
    withSaved({ steerMode: 'dpad', stickSize: 'small' });
    expect(loadSettings().steerMode).toBe('dpad');
    withSaved({ steerMode: 'floating' });
    expect(loadSettings().steerMode).toBe('floating');
  });
});
