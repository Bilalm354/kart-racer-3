import { describe, expect, it } from 'vitest';
import { PhysicsWorld } from '../src/core/physics';

// A single wall along the Z axis at x = 5, 40 m long.
const world = () => new PhysicsWorld([{ x: 5, z: 0, yaw: 0, length: 40 }]);

describe('collision', () => {
  it('moves freely when nothing is in the way', () => {
    const w = world();
    w.teleport(0, 0, 0);
    const r = w.move({ x: 1, y: 0, z: 2 });
    expect(r.moved.x).toBeCloseTo(1);
    expect(r.moved.z).toBeCloseTo(2);
    expect(r.wallNormal).toBeNull();
  });

  it('stops at a wall and reports its normal', () => {
    const w = world();
    w.teleport(0, 0, 0);
    let normal = null;
    for (let i = 0; i < 20; i++) normal = w.move({ x: 1, y: 0, z: 0 }).wallNormal ?? normal;
    expect(w.position.x).toBeLessThan(5 - 0.85 - 0.5 + 0.01);
    expect(normal?.x).toBeCloseTo(-1);
  });

  it('slides along a wall instead of sticking', () => {
    const w = world();
    w.teleport(3.6, 0, 0);
    const r = w.move({ x: 1, y: 0, z: 1 });
    expect(r.moved.z).toBeCloseTo(1, 1);
    expect(r.moved.x).toBeLessThan(0.1);
  });

  it('cannot tunnel through at high speed', () => {
    const w = world();
    w.teleport(0, 0, 0);
    w.move({ x: 12, y: 0, z: 0 });
    expect(w.position.x).toBeLessThan(5);
  });

  it('lands on the ground', () => {
    const w = world();
    w.teleport(0, 2, 0);
    const r = w.move({ x: 0, y: -3, z: 0 });
    expect(r.grounded).toBe(true);
    expect(w.position.y).toBe(0);
  });
});
