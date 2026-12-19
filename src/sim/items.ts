import { hypot } from '../core/detMath.js';
import type { TrackPath } from '../track/trackPath.js';

/**
 * Boost boxes: drive through one to store a boost (up to maxItems), fire it
 * whenever you like. Tap again quickly to chain stored boosts into a
 * stronger x2 / x3 boost. Pure and deterministic like the rest of the sim.
 *
 * Placement is "random" but fixed per track (seeded by the track id), so
 * every race on a track has the same boxes and a time trial stays fair.
 * Boxes come in loose groups scattered across the road: enough in each
 * group for the whole pack, but spread out so you have to steer for them;
 * a kart takes every box it touches while it has room.
 */

export const ITEM_RULES = {
  maxItems: 3,
  /** seconds a taken box takes to come back */
  respawn: 1.5,
  /** kart centre to box centre for a pickup, metres (a kart is ~2 m wide, a box ~1.9 m) */
  pickupRadius: 2,
  /** seconds of boost per stored item */
  boost: 1.1,
  /** a boost fired during another one adds to it, up to this many seconds */
  maxStack: 3.4,
  /**
   * Combo: another tap within this many seconds of the last one fires the
   * next stored boost as a stronger x2, then x3 boost.
   */
  comboWindow: 0.4,
  /** boost strength for x1, x2, x3 (1 = a normal boost's top speed) */
  comboStrength: [1, 1.2, 1.4] as const,
  /** groups of boxes per lap (a track can ask for more: TrackDef.boxGroups) */
  groups: 8,
  boxesPerGroup: 5,
  /** metres kept between group centres */
  groupGap: 50,
} as const;

export interface ItemBox {
  /** distance along the track (centreline) */
  s: number;
  /** metres right of the centreline */
  lateral: number;
  x: number;
  z: number;
  /** seconds until it's back; 0 = there to take */
  respawn: number;
}

/** Small seeded PRNG (mulberry32) so placement is the same on every device. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Is the road gentle (radius over 45 m) from `s - before` to `s + after`? */
function gentle(path: TrackPath, s: number, before: number, after: number): boolean {
  const n = path.samples.length;
  for (let d = -before; d <= after; d += 1.5) {
    const i = Math.floor((path.wrap(s + d) / path.length) * n) % n;
    if (Math.abs(path.samples[i]!.curvature) > 1 / 45) return false;
  }
  return true;
}

export function placeItemBoxes(path: TrackPath, padsAt: number[] = []): ItemBox[] {
  const def = path.def;
  const L = path.length;
  const startS = def.startAt * L;
  const rand = seededRandom(hashString(`boxes:${def.id}`));
  const half = def.width / 2 - 2.2;
  const boxes: ItemBox[] = [];
  const near = (a: number, b: number, d: number) => {
    const x = Math.abs(path.wrap(a) - path.wrap(b));
    return Math.min(x, L - x) < d;
  };

  const centres: number[] = [];
  const groups = def.boxGroups ?? ITEM_RULES.groups;
  for (let g = 0; g < groups; g++) {
    // spread the groups round the lap, each nudged a little at random, then
    // slid forward until it sits on a gentle stretch clear of the start, pads
    // and the other groups (else they pile onto the same straight)
    const start = startS + L * ((g + 0.35 + (rand() - 0.5) * 0.3) / groups);
    const fits = (c: number, gap: number) =>
      gentle(path, c, 25, 25) &&
      !near(c, startS, 60) &&
      !padsAt.some((p) => near(c, p, 30)) &&
      !centres.some((o) => near(c, o, gap));
    // a small track may run out of gentle stretches: then groups sit closer
    let center = start;
    for (const gap of [ITEM_RULES.groupGap, ITEM_RULES.groupGap / 2, 0]) {
      center = start;
      let found = false;
      for (let tries = 0; tries < Math.ceil(L / 4); tries++) {
        if (fits(center, gap)) {
          found = true;
          break;
        }
        center += 4;
      }
      if (found) break;
    }
    centres.push(center);
    // scatter along and across the road, keeping boxes apart; a group that
    // came out bunched in one lane is rolled again, so you steer for them
    let group: ItemBox[] = [];
    for (let roll = 0; roll < 10; roll++) {
      group = [];
      for (let b = 0; b < ITEM_RULES.boxesPerGroup; b++) {
        for (let tries = 0; tries < 50; tries++) {
          const s = path.wrap(center + (rand() - 0.5) * 22);
          const lateral = (rand() * 2 - 1) * half;
          const f = path.frameAt(s);
          const x = f.x + f.rx * lateral;
          const z = f.z + f.rz * lateral;
          if (group.every((o) => hypot(o.x - x, o.z - z) > 5) || tries === 49) {
            group.push({ s, lateral, x, z, respawn: 0 });
            break;
          }
        }
      }
      const lats = group.map((b) => b.lateral);
      if (Math.max(...lats) - Math.min(...lats) > def.width * 0.4) break;
    }
    boxes.push(...group);
  }
  return boxes;
}
