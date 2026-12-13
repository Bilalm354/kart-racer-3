/**
 * Small typed wrapper around localStorage. Everything degrades to "nothing
 * saved" if storage is unavailable (private browsing, quota, tests).
 */
const PREFIX = 'kart-racer:';

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = globalThis.localStorage?.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

import type { Difficulty } from '../sim/rivals';

export interface Settings {
  muted: boolean;
  ghost: boolean;
  quality: 'auto' | 'high' | 'low';
  name: string;
  kartColor: number;
  difficulty: Difficulty;
  trackId: string;
  /** undefined = follow the system's reduced-motion setting */
  reduceMotion?: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  muted: false,
  ghost: true,
  quality: 'auto',
  name: '',
  kartColor: 0,
  difficulty: 'easy',
  trackId: 'meadow-loop',
};

export function loadSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...load<Partial<Settings>>('settings', {}) };
}

export function saveSettings(s: Settings): void {
  save('settings', s);
}

export interface PersonalBest {
  totalMs: number | null;
  bestLapMs: number | null;
}

export function loadPersonalBest(trackId: string): PersonalBest {
  return load<PersonalBest>(`pb:${trackId}`, { totalMs: null, bestLapMs: null });
}

export function savePersonalBest(trackId: string, pb: PersonalBest): void {
  save(`pb:${trackId}`, pb);
}

export function formatTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--.---';
  const total = Math.max(0, Math.round(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rest = total % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
}
