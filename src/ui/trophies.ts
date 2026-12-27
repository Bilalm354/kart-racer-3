/**
 * Grand Prix trophies (docs/cups-plan.md): one per cup and difficulty, the best
 * kept on this device. 1st overall is gold, 2nd silver, 3rd bronze.
 */
import type { Medal } from '../rampage/rampageView';
import { load, save } from '../services/storage';
import type { Difficulty } from '../sim/rivals';
import { CUPS } from '../track/cups';

const KEY = 'trophies:v1';
const RANK: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 };
const PLACES: readonly Medal[] = ['gold', 'silver', 'bronze'];

/** by "cup:difficulty" */
export type Trophies = Partial<Record<string, Medal>>;

export const trophyFor = (place: number): Medal | null => PLACES[place - 1] ?? null;

export const trophyOf = (t: Trophies, cup: string, level: Difficulty): Medal | null => t[`${cup}:${level}`] ?? null;

/** `t` with this one added, or the same object if it's no better than what's there. */
export function withTrophy(t: Trophies, cup: string, level: Difficulty, medal: Medal | null): Trophies {
  const had = trophyOf(t, cup, level);
  if (!medal || (had && RANK[had] >= RANK[medal])) return t;
  return { ...t, [`${cup}:${level}`]: medal };
}

/** The next cup after this one (wrapping round) without a gold at this level; null once they're all gold. */
export function nextCup(t: Trophies, cup: string, level: Difficulty): string | null {
  const at = CUPS.findIndex((c) => c.id === cup);
  for (let i = 1; i <= CUPS.length; i++) {
    const c = CUPS[(at + i) % CUPS.length]!;
    if (trophyOf(t, c.id, level) !== 'gold') return c.id;
  }
  return null;
}

export function loadTrophies(): Trophies {
  const t = load<Trophies>(KEY, {});
  return t && typeof t === 'object' ? Object.fromEntries(Object.entries(t).filter(([, m]) => m && m in RANK)) : {};
}

/** Keep a cup's trophy if it beats the one there. */
export function awardTrophy(cup: string, level: Difficulty, place: number): void {
  const had = loadTrophies();
  const now = withTrophy(had, cup, level, trophyFor(place));
  if (now !== had) save(KEY, now);
}

/** A trophy cup picture; none won yet: an outline. */
export const trophyIcon = (medal: Medal | null): string =>
  `<svg class="trophy" data-medal="${medal ?? 'none'}" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5H3.5c0 4 1.5 6 4.5 6.5M17 5h3.5c0 4-1.5 6-4.5 6.5" fill="none"/><path d="M7 3h10v6.5a5 5 0 0 1-10 0zM10.7 14.3h2.6V18h-2.6zM7.5 18h9v3h-9z"/></svg>`;
