import type { AiProfile, RacerSpec } from './raceSim.js';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'expert'];

/** What makes a rival recognisable: the one habit you can spot from behind. */
export type Habit = 'drifter' | 'late' | 'wide' | 'blocker' | 'bumper' | 'hoarder' | 'rocket';

interface Level {
  /** top speed, as a share of yours */
  speed: number;
  /** how close to the cornering limit it drives (over 1 = trusts the slide) */
  pace: number;
  /** scales how gentle a bend it still drifts through */
  drift: number;
  rocket: number;
  items: number;
  /** how hard every rival leans on you alongside (below 0 = gives you room) */
  lean: number;
  /** who gives way when you touch: + = you, - = them */
  shove: number;
  /** your place on the grid, 1 = pole */
  start: number;
}

const LEVELS: Record<Difficulty, Level> = {
  // a casual should usually win: rivals also wait for you (RaceSim.rubberBand) and slip up near the end
  easy: { speed: 0.85, pace: 0.86, drift: 0.4, rocket: 0, items: 0.2, lean: -1, shove: -0.5, start: 3 },
  medium: { speed: 0.885, pace: 0.93, drift: 0.85, rocket: 0.35, items: 0.4, lean: 0, shove: 0, start: 5 },
  // need clean drifts and boosts to beat
  hard: { speed: 0.98, pace: 1.04, drift: 1, rocket: 0.7, items: 0.5, lean: 0.25, shove: 0.2, start: 8 },
  // your kart's speed, drifts everywhere, chains X2 / X3
  expert: { speed: 1, pace: 1.11, drift: 1.2, rocket: 0.9, items: 1, lean: 0.4, shove: 0.3, start: 8 },
};

/**
 * The same seven rivals every race, back of the grid to the front. `speed` is
 * a trim on the level's, so a slow habit doesn't always finish last.
 */
const RIVALS: { name: string; habit: Habit; speed: Record<Difficulty, number>; style: (L: Level) => Partial<AiProfile> }[] = [
  {
    // hugs the inside and moves across to defend
    name: 'Moss', habit: 'blocker', speed: { easy: 0, medium: 0.01, hard: 0.01, expert: 0 },
    style: (L) => ({ cornerCut: 0.8, wander: 0.5, bendBias: -3, block: L.lean < 0 ? 0 : 0.7 + L.lean }),
  },
  {
    // leans on you when alongside (not on Easy: everyone is polite there)
    name: 'Tank', habit: 'bumper', speed: { easy: 0.01, medium: 0.01, hard: 0.005, expert: 0 },
    style: (L) => ({ cornerCut: 0.8, wander: 1, lean: L.lean < 0 ? L.lean : 0.6 + L.lean, shove: L.lean < 0 ? L.shove : L.shove + 0.2 }),
  },
  {
    // slides through every bend, even the gentle ones and even on Easy
    name: 'Rosa', habit: 'drifter', speed: { easy: 0, medium: 0.015, hard: 0.01, expert: 0 },
    style: () => ({ cornerCut: 0.85, wander: 1, driftBelowRadius: 130 }),
  },
  {
    // saves three boosts for one big X3 late in the lap
    name: 'Fizz', habit: 'hoarder', speed: { easy: 0, medium: 0.02, hard: 0.03, expert: 0 },
    style: () => ({ cornerCut: 0.9, wander: 1.5, hoard: true, itemSkill: 0.6 }),
  },
  {
    // nails every start, then fades
    name: 'Pip', habit: 'rocket', speed: { easy: 0, medium: 0, hard: -0.005, expert: -0.01 },
    style: () => ({ cornerCut: 0.95, wander: 1, rocketStart: 1, fade: 0.05 }),
  },
  {
    // sweeps round the outside
    name: 'Juno', habit: 'wide', speed: { easy: 0.03, medium: 0.035, hard: 0.035, expert: 0 },
    style: () => ({ cornerCut: 0.35, wander: 1, bendBias: 5 }),
  },
  {
    // dives in late, sometimes runs wide
    name: 'Bolt', habit: 'late', speed: { easy: -0.01, medium: -0.02, hard: -0.035, expert: 0 },
    style: (L) => ({ cornerCut: 0.9, wander: 1.5, driftBelowRadius: 0, pace: Math.min(1.02, L.pace), lateBrake: 8 }),
  },
];

export const RIVAL_COUNT = RIVALS.length;
/** Eight karts share the boxes: they come back sooner than in a small race, or the pack behind the leader never gets one. */
const CPU_BOX_RESPAWN = 0.5;
/** Stand-in colours where nothing is drawn (replays, fingerprints, tests): colours don't touch the sim. */
const NO_COLORS: readonly number[] = RIVALS.map((_, i) => i + 1);

export const habitOf = (name: string): Habit | undefined => RIVALS.find((r) => r.name === name)?.habit;

export function rivalSpecs(difficulty: Difficulty, colors: readonly number[] = NO_COLORS): RacerSpec[] {
  return specsFrom(LEVELS[difficulty], (r) => r.speed[difficulty], colors);
}

function specsFrom(L: Level, trim: (r: (typeof RIVALS)[number]) => number, colors: readonly number[]): RacerSpec[] {
  return RIVALS.map((r, i) => {
    const style = r.style(L);
    return {
      name: r.name,
      color: colors[i % colors.length]!,
      ai: {
        pace: L.pace,
        rocketStart: L.rocket,
        itemSkill: L.items,
        wander: 1,
        lean: L.lean,
        shove: L.shove,
        drift: true,
        pass: true,
        ...style,
        speed: L.speed + trim(r),
        // the drifter slides at every level; the others by how good the level is
        driftBelowRadius: r.habit === 'drifter' ? style.driftBelowRadius : (style.driftBelowRadius ?? 70) * L.drift,
      },
    };
  });
}

/**
 * The seven rivals anywhere between two levels, for a ladder that climbs
 * on past Expert (Climb): 0 = Easy's karts, 1 = Medium's, 2 = Hard's, 3 = Expert's.
 * Past 3 they are Expert's with `extra` more top speed for every step, and
 * below 0 Easy's with that much less.
 */
export function rivalSpecsAt(level: number, extra: number, colors: readonly number[] = NO_COLORS): RacerSpec[] {
  const at = Math.max(0, Math.min(DIFFICULTIES.length - 1, level));
  const i = Math.min(DIFFICULTIES.length - 2, Math.floor(at));
  const lo = DIFFICULTIES[i]!;
  const hi = DIFFICULTIES[i + 1]!;
  const mix = (a: number, b: number) => a + (b - a) * (at - i);
  const L = { ...LEVELS[lo] };
  for (const k of Object.keys(L) as (keyof Level)[]) L[k] = mix(LEVELS[lo][k], LEVELS[hi][k]);
  L.speed += (level - at) * extra;
  return specsFrom(L, (r) => mix(r.speed[lo], r.speed[hi]), colors);
}

/** Seconds a taken box takes to come back with a full CPU grid. */
export const cpuBoxRespawn = CPU_BOX_RESPAWN;

/**
 * A race against the CPU at this level: everyone on the grid (you are racer 0,
 * in the level's grid spot) and the level's race rules. The game, the
 * background finish, the server's replay check and the fingerprints all build
 * their race from this, so they can't drift apart.
 */
export function cpuRace(you: RacerSpec, difficulty: Difficulty, colors?: readonly number[]): {
  specs: RacerSpec[];
  rules: { rubberBand: boolean; easy: boolean; boxRespawn: number };
} {
  const rivals = rivalSpecs(difficulty, colors);
  // slot 0 is the back of the grid
  const mine = rivals.length + 1 - LEVELS[difficulty].start;
  const easy = difficulty === 'easy';
  return {
    specs: [{ ...you, gridSlot: mine }, ...rivals.map((r, i) => ({ ...r, gridSlot: i < mine ? i : i + 1 }))],
    rules: { rubberBand: easy, easy, boxRespawn: CPU_BOX_RESPAWN },
  };
}
