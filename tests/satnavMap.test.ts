import { describe, expect, it } from 'vitest';
import { satnavHeading, satnavRotation, turnToward } from '../src/ui/satnavMap';

/** Where a world point lands on the satnav (relative to you) once the map is turned for `heading`. */
function onMap(heading: number, dx: number, dz: number) {
  const rad = (satnavRotation(heading) * Math.PI) / 180;
  const x = -dx, y = -dz; // map is (-x, -z), like the track map
  return { x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) };
}

describe('satnav', () => {
  it('always puts the road ahead at the top, whichever way you face', () => {
    for (const yaw of [0, 0.7, Math.PI / 2, 2.5, Math.PI, -1.2]) {
      // a point 50 m ahead: forward = (sin yaw, cos yaw)
      const p = onMap(yaw, Math.sin(yaw) * 50, Math.cos(yaw) * 50);
      expect(p.x).toBeCloseTo(0, 6);
      expect(p.y).toBeCloseTo(-50, 6);
      // and your right (-cos yaw, sin yaw) is on the right
      const r = onMap(yaw, -Math.cos(yaw) * 20, Math.sin(yaw) * 20);
      expect(r.x).toBeCloseTo(20, 6);
      expect(r.y).toBeCloseTo(0, 6);
    }
  });

  it('follows the way you move while drifting, the way you face when slow', () => {
    // facing 0.5 rad off while sliding straight along +Z
    expect(satnavHeading({ x: 0, z: 0, yaw: 0.5, vx: 0, vz: 20 })).toBeCloseTo(0, 6);
    expect(satnavHeading({ x: 0, z: 0, yaw: 0.5, vx: 0, vz: 1 })).toBe(0.5);
  });

  it('turns the short way round', () => {
    expect(turnToward(3.1, -3.1, 1)).toBeCloseTo(2 * Math.PI - 3.1, 6);
    expect(turnToward(0, 1, 0.5)).toBeCloseTo(0.5, 6);
  });
});
