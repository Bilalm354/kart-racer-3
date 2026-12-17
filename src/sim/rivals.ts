import type { AiProfile, RacerSpec } from './raceSim.js';

export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

/** Three rivals, each with its own habits; difficulty scales all of them. */
const RIVALS: { name: string; style: Partial<AiProfile> }[] = [
  // tidy, follows the racing line closely
  { name: 'Pip', style: { cornerCut: 0.95, lateralBias: 0, wander: 1 } },
  // wide lines, drifts a lot
  { name: 'Rosa', style: { cornerCut: 0.6, lateralBias: 1.5, wander: 2.5, driftBelowRadius: 85 } },
  // brakes late, hugs the inside, fewer drifts
  { name: 'Bolt', style: { cornerCut: 0.8, lateralBias: -1.5, wander: 1.5, driftBelowRadius: 45 } },
];

const LEVELS: Record<Difficulty, { speed: [number, number, number]; pace: number; drift: number; rocket: number; items: number }> = {
  // a new player who keeps it on the road should beat these
  easy: { speed: [0.87, 0.845, 0.85], pace: 0.86, drift: 0.4, rocket: 0, items: 0.2 },
  medium: { speed: [0.915, 0.89, 0.905], pace: 0.93, drift: 0.85, rocket: 0.35, items: 0.4 },
  // need clean drifts and boosts to beat
  hard: { speed: [0.93, 0.9, 0.9], pace: 0.99, drift: 1, rocket: 0.8, items: 0.5 },
};

export function rivalSpecs(difficulty: Difficulty, colors: number[]): RacerSpec[] {
  const L = LEVELS[difficulty];
  return RIVALS.map((r, i) => ({
    name: r.name,
    color: colors[i % colors.length]!,
    ai: {
      speed: L.speed[i]!,
      pace: L.pace,
      rocketStart: L.rocket,
      itemSkill: L.items,
      wander: r.style.wander ?? 1,
      cornerCut: r.style.cornerCut,
      lateralBias: r.style.lateralBias,
      drift: L.drift > 0,
      driftBelowRadius: (r.style.driftBelowRadius ?? 70) * L.drift,
    },
  }));
}
