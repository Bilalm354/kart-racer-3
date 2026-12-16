import { describe, expect, it } from 'vitest';
import type { LivePose } from '../src/shared/liveProtocol';
import { MAX_EXTRAPOLATE_S, PoseBuffer } from '../src/services/poseBuffer';

const at = (t: number, x: number, yaw = 0): LivePose => ({ t, x, y: 0, z: 0, yaw, speed: 10, drift: 0, progress: x });

describe('rival pose buffer', () => {
  it('interpolates between samples, even when they arrive out of order', () => {
    const b = new PoseBuffer();
    b.push([at(0, 0), at(0.05, 1)]);
    b.push([at(0.02, 99)]); // late: ignored
    b.push([at(0.1, 2)]);
    expect(b.sample(0.025)!.x).toBeCloseTo(0.5);
    expect(b.sample(0.075)!.x).toBeCloseTo(1.5);
  });

  it('turns the short way round', () => {
    const b = new PoseBuffer();
    b.push([at(0, 0, Math.PI - 0.1), at(1, 0, -Math.PI + 0.1)]);
    expect(Math.abs(b.sample(0.5)!.yaw)).toBeCloseTo(Math.PI);
  });

  it('guesses ahead from speed for a moment, then holds', () => {
    const b = new PoseBuffer();
    b.push([at(0, 0)]);
    // yaw 0 = facing +Z
    expect(b.sample(0.1)!.z).toBeCloseTo(1);
    expect(b.sample(5)!.z).toBeCloseTo(10 * MAX_EXTRAPOLATE_S);
  });

  it('holds the oldest pose for a time before it (a clock a little behind the sender\'s)', () => {
    const b = new PoseBuffer();
    b.push([at(10, 5)]);
    expect(b.sample(9)!.x).toBe(5);
    b.push([at(10.1, 6)]);
    expect(b.sample(9)!.x).toBe(5);
  });

  it('is empty until the first pose', () => {
    expect(new PoseBuffer().sample(1)).toBeNull();
  });
});
