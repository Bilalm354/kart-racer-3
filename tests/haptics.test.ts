import { describe, expect, it, vi } from 'vitest';
import { Haptics } from '../src/core/haptics';

describe('Haptics', () => {
  it('emits distinct patterns when enabled', () => {
    const vib = vi.fn<(pattern: number | number[]) => boolean>(() => true);
    let clock = 1000;
    const h = new Haptics(true, vib, () => clock);

    h.pickup();
    h.driftLevel(1);
    h.driftLevel(3);
    h.boost(1);
    h.boost(2);
    h.boost(3);
    h.start('perfect');
    h.start('early');
    h.bump(10);

    expect(vib.mock.calls.map((c) => c[0])).toEqual([
      15,
      12,
      28,
      25,
      [20, 20, 30],
      [25, 20, 45],
      [20, 20, 35],
      [35, 35, 35],
      26,
    ]);

    // Throttles rapid bumps within 45 ms cooldown, allows after 45 ms
    clock = 1020;
    h.bump(14);
    expect(vib).toHaveBeenCalledTimes(9);
    clock = 1050;
    h.bump(14);
    expect(vib).toHaveBeenCalledTimes(10);
  });

  it('suppresses all vibrations when disabled and safely no-ops without navigator.vibrate', () => {
    const vib = vi.fn(() => true);
    const h = new Haptics(false, vib);
    h.pickup();
    h.driftLevel(2);
    h.boost(3);
    h.bump(20);
    h.start('good');
    expect(vib).not.toHaveBeenCalled();

    const defaultHaptics = new Haptics(true);
    expect(() => {
      defaultHaptics.pickup();
      defaultHaptics.boost(2);
      defaultHaptics.bump(12);
    }).not.toThrow();
  });
});
