/**
 * "Hold BRAKE to reverse": shown while the player sits (nearly) still
 * mid-race, every time, so someone nosed into a barrier learns reverse
 * before the sim puts them back on the road (UNSTICK in sim/raceSim.ts).
 * Looks only: nothing here touches the sim.
 */
import { UNSTICK } from '../sim/raceSim';

/** seconds stopped before the tip shows */
export const STUCK_TIP_AFTER = 1.2;

export class StuckTip {
  private still = 0;

  /** `speed`: the kart's speed (m/s); `active`: racing, unpaused, not finished. True while the tip shows. */
  update(speed: number, active: boolean, dt: number): boolean {
    this.still = active && speed < UNSTICK.speed ? this.still + dt : 0;
    return this.still >= STUCK_TIP_AFTER;
  }

  reset() {
    this.still = 0;
  }
}

/** Which control reverses: BRAKE when it shows, else DRIFT (held while stopped); ↓ on a keyboard. */
export function stuckTip(touch: boolean, brakeButton: boolean): { text: string; cue: 'brake' | 'drift' | null } {
  if (!touch) return { text: 'Hold ↓ to reverse', cue: null };
  return brakeButton ? { text: 'Hold BRAKE to reverse', cue: 'brake' } : { text: 'Hold DRIFT to reverse', cue: 'drift' };
}
