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

import type { SteerMode } from '../core/input';
import type { Difficulty } from '../sim/rivals';

/** Volume of each sound group, 0..1. */
export interface Volumes {
  music: number;
  engine: number;
  effects: number;
}

export interface Settings {
  /** quick mute: silences everything without touching the volumes */
  muted: boolean;
  volumes: Volumes;
  steerMode: SteerMode;
  ghost: boolean;
  quality: 'auto' | 'high' | 'low';
  name: string;
  kartColor: number;
  difficulty: Difficulty;
  trackId: string;
  /** Quick Race: single race or Grand Prix; Time Trial: one track or all tracks */
  raceKind: 'single' | 'all';
  trialKind: 'single' | 'all';
  /** set after the first race: the title stops pointing at "Start here" */
  played: boolean;
  /** undefined = follow the system's reduced-motion setting */
  reduceMotion?: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  muted: false,
  volumes: { music: 0.6, engine: 0.6, effects: 0.9 },
  steerMode: 'fixed',
  ghost: true,
  quality: 'auto',
  name: '',
  kartColor: 0,
  difficulty: 'easy',
  trackId: 'meadow-loop',
  raceKind: 'single',
  trialKind: 'single',
  played: false,
};

export function loadSettings(): Settings {
  const saved = load<Partial<Settings>>('settings', {});
  // settings saved by an older version: they have played before
  const played = saved.played ?? Object.keys(saved).length > 0;
  // Older versions saved a stick size and had the floating stick as the default:
  // move them once to the new default, the large fixed stick.
  const legacy = saved as Partial<Settings> & { stickSize?: unknown };
  if ('stickSize' in legacy) {
    if (legacy.steerMode === 'floating') legacy.steerMode = 'fixed';
    delete legacy.stickSize;
  }
  return { ...DEFAULT_SETTINGS, ...legacy, played, volumes: { ...DEFAULT_SETTINGS.volumes, ...saved.volumes } };
}

export function saveSettings(s: Settings): void {
  save('settings', s);
}

export interface PersonalBest {
  totalMs: number | null;
  bestLapMs: number | null;
}

/**
 * Personal bests (and ghosts) are filed under the track's ruleset
 * fingerprint (sim/ruleset.ts): when the track or the handling changes, old
 * times no longer show instead of being compared with new ones.
 */
export function loadPersonalBest(trackId: string, ruleset: string): PersonalBest {
  return load<PersonalBest>(`pb:${trackId}:${ruleset}`, { totalMs: null, bestLapMs: null });
}

export function savePersonalBest(trackId: string, ruleset: string, pb: PersonalBest): void {
  save(`pb:${trackId}:${ruleset}`, pb);
}

export function formatTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--.---';
  const total = Math.max(0, Math.round(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rest = total % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
}
