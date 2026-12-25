import { describe, expect, it } from 'vitest';
import { eventPage, shouldCount, withoutQuery } from '../src/services/analytics';

describe('analytics', () => {
  it('never sends what a link carries (codes, the creator key)', () => {
    expect(withoutQuery('https://kart-racer-3.vercel.app/?creator=secret&r=ABCD#x')).toBe('https://kart-racer-3.vercel.app/');
    expect(withoutQuery('https://kart-racer-3.vercel.app/event/race-started/daily')).toBe('https://kart-racer-3.vercel.app/event/race-started/daily');
  });

  it('an event is only its name and the kind of race', () => {
    expect(eventPage('score-saved', 'rampage')).toEqual({ route: '/event/score-saved', path: '/event/score-saved/rampage' });
  });

  it('counts players on the site, not tests, bots or local runs', () => {
    expect(shouldCount('kart-racer-3.vercel.app', '?daily=2026-12-29', true)).toBe(true);
    expect(shouldCount('kart-racer-3.vercel.app', '?bot', true)).toBe(false);
    expect(shouldCount('kart-racer-3.vercel.app', '?test', true)).toBe(false);
    expect(shouldCount('localhost', '', true)).toBe(false);
    expect(shouldCount('kart-racer-3.vercel.app', '', false)).toBe(false);
  });
});
