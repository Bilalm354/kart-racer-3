import { describe, expect, it } from 'vitest';
import {
  createKartState, forwardSpeed, stepKart, TUNING, type KartInput, type StepEnv,
} from '../src/sim/kartPhysics';

const DT = 1 / 60;
const road: StepEnv = { surface: 'road', onBoostPad: false };
const grass: StepEnv = { surface: 'grass', onBoostPad: false };
const input = (p: Partial<KartInput>): KartInput => ({ throttle: 0, brake: 0, steer: 0, drift: false, ...p });

function run(seconds: number, inp: KartInput, env = road, s = createKartState()) {
  const events = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    events.push(...stepKart(s, inp, env, DT));
    s.x += s.vx * DT;
    s.z += s.vz * DT;
    s.vy = 0;
  }
  return { s, events };
}

describe('kart handling', () => {
  it('accelerates quickly and tops out at max speed', () => {
    const { s: after1 } = run(1, input({ throttle: 1 }));
    expect(forwardSpeed(after1)).toBeGreaterThan(15);
    const { s } = run(8, input({ throttle: 1 }));
    expect(forwardSpeed(s)).toBeLessThanOrEqual(TUNING.maxSpeed + 0.01);
    expect(forwardSpeed(s)).toBeGreaterThan(TUNING.maxSpeed * 0.97);
    expect(s.z).toBeGreaterThan(100); // yaw 0 drives along +Z
  });

  it('is slower on grass', () => {
    const { s } = run(6, input({ throttle: 1 }), grass);
    expect(forwardSpeed(s)).toBeLessThanOrEqual(TUNING.maxSpeed * TUNING.grassSpeedFactor + 0.01);
  });

  it('steering right turns toward -X', () => {
    const s = createKartState();
    run(1.5, input({ throttle: 1 }), road, s);
    run(0.6, input({ throttle: 1, steer: 1 }), road, s);
    expect(s.yaw).toBeLessThan(-0.5);
    expect(s.x).toBeLessThan(0);
  });

  it('keeps most of its speed through a turn', () => {
    const s = createKartState();
    run(5, input({ throttle: 1 }), road, s);
    run(2, input({ throttle: 1, steer: 1 }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(TUNING.maxSpeed * 0.85);
  });

  it('can reverse', () => {
    const { s } = run(2, input({ brake: 1 }));
    expect(forwardSpeed(s)).toBeLessThan(-5);
  });

  it('drifting charges up and releasing gives a boost', () => {
    const s = createKartState();
    run(3, input({ throttle: 1 }), road, s);
    const { events } = run(2.2, input({ throttle: 1, steer: 1, drift: true }), road, s);
    expect(events.some((e) => e.type === 'drift-start')).toBe(true);
    expect(s.driftLevel).toBeGreaterThanOrEqual(2);
    const release = run(DT, input({ throttle: 1 }), road, s);
    expect(release.events.some((e) => e.type === 'boost')).toBe(true);
    run(0.5, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(TUNING.maxSpeed);
  });

  it('steering into the drift charges faster than steering out', () => {
    const a = createKartState();
    const b = createKartState();
    run(3, input({ throttle: 1 }), road, a);
    run(3, input({ throttle: 1 }), road, b);
    run(0.1, input({ throttle: 1, steer: 1, drift: true }), road, a);
    run(0.1, input({ throttle: 1, steer: 1, drift: true }), road, b);
    run(1, input({ throttle: 1, steer: 1, drift: true }), road, a);
    run(1, input({ throttle: 1, steer: -1, drift: true }), road, b);
    expect(a.driftCharge).toBeGreaterThan(b.driftCharge * 1.5);
  });

  it('a drift that is too slow or too short gives no boost', () => {
    const s = createKartState();
    run(3, input({ throttle: 1 }), road, s);
    run(0.3, input({ throttle: 1, steer: 1, drift: true }), road, s);
    const { events } = run(DT, input({ throttle: 1 }), road, s);
    expect(events.some((e) => e.type === 'boost')).toBe(false);
  });

  it('boost pads push the kart past its normal top speed', () => {
    const s = createKartState();
    run(6, input({ throttle: 1 }), road, s);
    const { events } = run(0.1, input({ throttle: 1 }), { surface: 'road', onBoostPad: true }, s);
    expect(events.some((e) => e.type === 'boost')).toBe(true);
    run(0.6, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(TUNING.maxSpeed * 1.2);
  });
});
