import type { Medal } from '../rampage/rampageView';
import { TUNING } from '../sim/kartPhysics';

/**
 * Daily medal targets (look/UI only: rulesets and saved dailies stay untouched).
 * Scaled from track length / top speed so most players can earn Gold:
 * on 24 Dec (954 m, 25.45 s base), Gold = 0:34, Silver = 0:41, Bronze = 0:48.
 * "Player" (31.583 s) clears Gold with room to spare; a full-grass lap (~2x base) misses Bronze.
 */
export const DAILY_MEDAL_FACTORS = { gold: 1.35, silver: 1.6, bronze: 1.9 } as const;

export interface DailyMedalTarget {
  medal: Medal;
  ms: number;
}

/** Bronze, Silver and Gold whole-second targets for a daily track length (m), ascending prestige. */
export function dailyMedals(lengthM: number): readonly [DailyMedalTarget, DailyMedalTarget, DailyMedalTarget] {
  const base = lengthM / TUNING.maxSpeed;
  const gold = Math.max(1000, Math.round(base * DAILY_MEDAL_FACTORS.gold) * 1000);
  const silver = Math.max(gold + 1000, Math.round(base * DAILY_MEDAL_FACTORS.silver) * 1000);
  const bronze = Math.max(silver + 1000, Math.round(base * DAILY_MEDAL_FACTORS.bronze) * 1000);
  return [
    { medal: 'bronze', ms: bronze },
    { medal: 'silver', ms: silver },
    { medal: 'gold', ms: gold },
  ];
}

/** The medal earned by `totalMs` on a daily of `lengthM` metres, and the next medal up with time missing. */
export function dailyMedalFor(
  totalMs: number,
  lengthM: number,
): { medal: Medal | null; next: { medal: Medal; targetMs: number; needMs: number } | null } {
  const list = dailyMedals(lengthM);
  const won = list.filter((m) => totalMs <= m.ms).at(-1);
  const next = list.find((m) => totalMs > m.ms);
  return {
    medal: won?.medal ?? null,
    next: next ? { medal: next.medal, targetMs: next.ms, needMs: totalMs - next.ms } : null,
  };
}

/** Format a whole-second medal target as "M:SS" (e.g. "0:34", "1:04"). */
export function medalTargetText(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

/** "1.23 s to gold", rounded up so it never reads "0.00 s", or '' once Gold is earned. */
export function dailyMedalNextText(next: { medal: Medal; needMs: number } | null): string {
  if (!next) return '';
  return `${(Math.max(1, Math.ceil(next.needMs / 10)) / 100).toFixed(2)} s to ${next.medal}`;
}
