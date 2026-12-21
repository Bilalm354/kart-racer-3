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
import type { GhostLap } from '../sim/ghost';
import type { Livery } from '../render/kartModel';

const LIVERY_IDS: readonly Livery[] = ['none', 'stripes', 'flames'];

/** Volume of each sound group, 0..1. */
export interface Volumes {
  music: number;
  engine: number;
  effects: number;
}

export interface Settings {
  /** quick mute: silences everything without touching the volumes (on until the player turns sound on) */
  muted: boolean;
  volumes: Volumes;
  steerMode: SteerMode;
  /** always show the BRAKE touch button (off: it pops up only when stuck on a wall; DRIFT also reverses when stopped) */
  brakeButton: boolean;
  /** BRAKE became on by default (Dec 2026): turned on once for everyone, after that their choice stands */
  brakeOnce: boolean;
  ghost: boolean;
  /** the whole-track map in the race HUD */
  trackMap: boolean;
  /** the satnav (heading-up map of the road around you) in the race HUD */
  satnav: boolean;
  /** both maps became off by default (Dec 2026): turned off once for everyone, after that their choice stands */
  mapsOnce: boolean;
  quality: 'auto' | 'high' | 'low';
  name: string;
  kartColor: number;
  /** looks only: paint design and race number (null = none) on the player's kart */
  kartLivery: Livery;
  kartNumber: number | null;
  /** a name plate with your name on the back of the kart */
  kartPlate: boolean;
  difficulty: Difficulty;
  trackId: string;
  /** Quick Race: single race or Grand Prix; Time Trial: one track or all tracks */
  raceKind: 'single' | 'all';
  trialKind: 'single' | 'all';
  /** set after the first race: the title stops pointing at "Start here" */
  played: boolean;
  /** the first-race "Hold DRIFT + steer" tip was shown (or wasn't needed) */
  driftTip: boolean;
  /** fired an X2 combo once: the "2 boosts! Tap twice fast" tips stop showing */
  comboDone: boolean;
  /** the first Rampage's "Ram karts into the walls" tip was shown */
  rampageTip: boolean;
  /** undefined = follow the system's reduced-motion setting */
  reduceMotion?: boolean;
}

const DEFAULT_SETTINGS: Settings = {
  muted: true,
  volumes: { music: 0.6, engine: 0.6, effects: 0.9 },
  steerMode: 'fixed',
  brakeButton: true,
  brakeOnce: true,
  ghost: true,
  trackMap: false,
  satnav: false,
  mapsOnce: true,
  quality: 'auto',
  name: '',
  kartColor: 0,
  kartLivery: 'none',
  kartNumber: null,
  kartPlate: false,
  difficulty: 'easy',
  trackId: 'meadow-loop',
  raceKind: 'single',
  trialKind: 'single',
  played: false,
  driftTip: false,
  comboDone: false,
  rampageTip: false,
};

export function loadSettings(): Settings {
  const saved = load<Partial<Settings>>('settings', {});
  // settings saved by an older version: they have played before
  const played = saved.played ?? Object.keys(saved).length > 0;
  // someone who played before this tip existed doesn't need it
  const driftTip = saved.driftTip ?? played;
  const out = { ...DEFAULT_SETTINGS, ...saved, played, driftTip, volumes: { ...DEFAULT_SETTINGS.volumes, ...saved.volumes } };
  if (out.steerMode !== 'fixed' && out.steerMode !== 'floating') out.steerMode = 'fixed';
  if (!LIVERY_IDS.includes(out.kartLivery)) out.kartLivery = 'none';
  if (typeof out.kartPlate !== 'boolean') out.kartPlate = false;
  if (typeof out.brakeButton !== 'boolean') out.brakeButton = true;
  if (saved.brakeOnce !== true) {
    out.brakeButton = true;
    out.brakeOnce = true;
  }
  if (typeof out.trackMap !== 'boolean') out.trackMap = false;
  if (typeof out.satnav !== 'boolean') out.satnav = false;
  if (saved.mapsOnce !== true) {
    out.trackMap = false;
    out.satnav = false;
    out.mapsOnce = true;
  }
  if (out.kartNumber !== null && !(Number.isInteger(out.kartNumber) && out.kartNumber >= 1 && out.kartNumber <= 99)) out.kartNumber = null;
  return out;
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

/** A rival's whole run from an online race, kept to race again in Time Trial. */
export interface SavedGhost {
  name: string;
  lap: GhostLap;
  /** Date.now() it was saved */
  at: number;
}

/** saved ghosts kept per track (the newest) */
const SAVED_GHOSTS = 5;

export function loadSavedGhosts(trackId: string, ruleset: string): SavedGhost[] {
  // ghostruns: (ghosts: once held best laps)
  const list = load<SavedGhost[]>(`ghostruns:${trackId}:${ruleset}`, []);
  return Array.isArray(list) ? list.filter((g) => g && typeof g.name === 'string' && g.lap && Array.isArray(g.lap.data)) : [];
}

/** One per name: a faster run replaces theirs; newest first, at most SAVED_GHOSTS. */
export function addSavedGhost(trackId: string, ruleset: string, g: SavedGhost): void {
  const list = loadSavedGhosts(trackId, ruleset);
  const same = list.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
  if (same && same.lap.lapMs <= g.lap.lapMs) return;
  const rest = list.filter((x) => x !== same);
  save(`ghostruns:${trackId}:${ruleset}`, [g, ...rest].slice(0, SAVED_GHOSTS));
}

/** Wins and losses against each friend in online races, by name. */
export interface HeadToHead {
  w: number;
  l: number;
}

const h2hKey = (name: string) => name.trim().toLowerCase();

export function loadHeadToHead(name: string): HeadToHead {
  const all = load<Record<string, HeadToHead>>('h2h', {});
  return all[h2hKey(name)] ?? { w: 0, l: 0 };
}

export function recordHeadToHead(name: string, won: boolean): void {
  const all = load<Record<string, HeadToHead>>('h2h', {});
  const k = h2hKey(name);
  const r = all[k] ?? { w: 0, l: 0 };
  if (won) r.w++;
  else r.l++;
  all[k] = r;
  save('h2h', all);
}

export function formatTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--.---';
  const total = Math.max(0, Math.round(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rest = total % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
}
