/**
 * The first-race drift tip (docs/new-player-plan.md, ticket 7): once per
 * player, as they come up to the first hairpin of their first race, a
 * "Hold DRIFT + steer" hint (Space on a keyboard). Someone who drifts before
 * then never sees it. Looks only: nothing here touches the sim.
 */
import type { TrackPath } from '../track/trackPath';

/** a corner tighter than this radius (m) is a hairpin, as in tests/track.test.ts */
const HAIRPIN_RADIUS = 25;
/** the tip shows from this far before the hairpin (m) ... */
export const TIP_LEAD = 80;
/** ... until a little way into it */
const TIP_TAIL = 15;
/** and stays up at most this long (s) */
const TIP_SECONDS = 4;

/** Distance from the start line to the first hairpin, along the track (m), or null if it has none. */
export function firstHairpin(path: TrackPath): number | null {
  const startS = path.def.startAt * path.length;
  let best: number | null = null;
  for (const p of path.samples) {
    if (Math.abs(p.curvature) <= 1 / HAIRPIN_RADIUS) continue;
    const into = path.wrap(p.s - startS);
    // not one the grid sits in (or just past)
    if (into < TIP_LEAD / 2) continue;
    if (best === null || into < best) best = into;
  }
  return best;
}

export type DriftTipState = 'waiting' | 'showing' | 'done';

/** Decides, each frame of lap 1, whether the tip shows. */
export class DriftTip {
  state: DriftTipState = 'done';
  private hairpin: number | null = null;
  private shownFor = 0;

  /** A race starts: arm the tip if the player hasn't had it. */
  reset(path: TrackPath, needed: boolean) {
    this.hairpin = needed ? firstHairpin(path) : null;
    this.state = this.hairpin === null ? 'done' : 'waiting';
    this.shownFor = 0;
  }

  /**
   * `progress`: metres into the race; `drifting`: the player is drifting.
   * Returns true the frame the tip first shows (save that it was shown).
   */
  update(progress: number, drifting: boolean, dt: number): boolean {
    if (this.state === 'done' || this.hairpin === null) return false;
    if (this.state === 'waiting') {
      // already drifting: they know
      if (drifting) {
        this.state = 'done';
        return true;
      }
      if (progress >= this.hairpin - TIP_LEAD && progress < this.hairpin + TIP_TAIL) {
        this.state = 'showing';
        this.shownFor = 0;
        return true;
      }
      if (progress >= this.hairpin + TIP_TAIL) this.state = 'done';
      return false;
    }
    this.shownFor += dt;
    if (drifting || this.shownFor > TIP_SECONDS || progress >= this.hairpin + TIP_TAIL) this.state = 'done';
    return false;
  }

  get showing(): boolean {
    return this.state === 'showing';
  }
}

/** What the tip says: the DRIFT button on touch, Space on a keyboard. */
export const driftTipText = (touch: boolean) => (touch ? 'Hold DRIFT + steer' : 'Hold Space + steer');
