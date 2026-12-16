import { describe, expect, it } from 'vitest';
import {
  addBoost, createKartState, driftRadius, driftSlideTime, forwardSpeed, gripYawRate, stepKart, TUNING, type KartInput, type StepEnv,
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

  it('holding DRIFT while stopped reverses, even with the throttle on (no BRAKE button on phones)', () => {
    const { s } = run(2, input({ throttle: 1, drift: true }));
    expect(forwardSpeed(s)).toBeLessThan(-5);
    // let go and it drives forward again
    run(2, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(5);
  });

  it('holding DRIFT at speed never brakes', () => {
    const s = createKartState();
    run(3, input({ throttle: 1 }), road, s);
    const before = forwardSpeed(s);
    run(0.5, input({ throttle: 1, drift: true }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(before * 0.95);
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

  it('drift boosts are gentler than pads, so the kart stays controllable on a corner exit', () => {
    const peak = (give: (s: ReturnType<typeof createKartState>) => void) => {
      const s = createKartState();
      run(6, input({ throttle: 1 }), road, s);
      give(s);
      let best = 0;
      for (let i = 0; i < 90; i++) {
        run(DT, input({ throttle: 1 }), road, s);
        best = Math.max(best, forwardSpeed(s));
      }
      return best;
    };
    const drift = peak((s) => addBoost(s, 1, TUNING.driftBoostStrength));
    const full = peak((s) => addBoost(s, 1));
    expect(drift).toBeGreaterThan(TUNING.maxSpeed * 1.15);
    expect(drift).toBeLessThan(full - 4);
  });

  it('eases off the line instead of jolting, but is still quick', () => {
    const { s: early } = run(0.1, input({ throttle: 1 }));
    const { s: later } = run(0.5, input({ throttle: 1 }));
    // the first tenth of a second gains far less than its share
    expect(forwardSpeed(early)).toBeLessThan(forwardSpeed(later) * 0.2 * 0.6);
    expect(forwardSpeed(later)).toBeGreaterThan(6);
  });

  it('boosts ramp in rather than snapping to full speed', () => {
    const s = createKartState();
    run(6, input({ throttle: 1 }), road, s);
    addBoost(s, 1);
    run(1 / 30, input({ throttle: 1 }), road, s);
    const justAfter = forwardSpeed(s);
    expect(justAfter - TUNING.maxSpeed).toBeLessThan(1);
    run(0.6, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(TUNING.maxSpeed * 1.25);
  });

  it('tapers out after a boost instead of dropping straight back to top speed', () => {
    const s = createKartState();
    run(6, input({ throttle: 1 }), road, s);
    addBoost(s, 1);
    run(1, input({ throttle: 1 }), road, s);
    expect(s.boostTime).toBe(0);
    const atEnd = forwardSpeed(s);
    // no frame loses much speed...
    let worstDrop = 0;
    let prev = atEnd;
    for (let i = 0; i < 90; i++) {
      run(DT, input({ throttle: 1 }), road, s);
      worstDrop = Math.max(worstDrop, prev - forwardSpeed(s));
      prev = forwardSpeed(s);
    }
    expect(worstDrop).toBeLessThan(0.25); // < 15 m/s² at 60 Hz
    // ...but it does settle back to normal within a couple of seconds
    run(1.5, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeLessThan(TUNING.maxSpeed + 0.5);
  });

  it('drifts can be tight enough for a hairpin and loose enough for a sweeper', () => {
    expect(driftRadius(1)).toBeLessThan(17); // hairpins are ~17 m on the centreline
    expect(driftRadius(-1)).toBeGreaterThan(60); // sweepers are 60-70 m
    expect(driftRadius(0)).toBeGreaterThan(25);
  });

  it('a full-lock drift holds a hairpin at top speed without the brake', () => {
    // the brake is out of reach of a thumb on DRIFT, so full lock must do the job
    const pathRadius = (steer: number) => {
      const s = createKartState();
      s.vz = TUNING.maxSpeed;
      run(0.3, input({ throttle: 1, steer, drift: true }), road, s);
      const pts: [number, number][] = [];
      for (let i = 0; i < 90; i++) {
        stepKart(s, input({ throttle: 1, steer, drift: true }), road, 1 / 60);
        s.x += s.vx / 60;
        s.z += s.vz / 60;
        pts.push([s.x, s.z]);
      }
      const [a, b, c] = [pts[0]!, pts[45]!, pts[89]!];
      const d = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      return { r: (d(a, b) * d(b, c) * d(c, a)) / (4 * area), speed: forwardSpeed(s) };
    };
    const full = pathRadius(1);
    expect(full.r).toBeLessThan(16); // the tightest hairpins are 16 m on the centreline
    expect(full.speed).toBeLessThan(TUNING.maxSpeed - 4); // it scrubs speed...
    expect(full.speed).toBeGreaterThan(TUNING.driftScrubFloor - 0.5); // ...but never stalls the drift
    // a relaxed drift keeps its speed
    expect(pathRadius(0.4).speed).toBeGreaterThan(TUNING.maxSpeed - 1);
  });

  it('a new drift slides straight on while the nose swings out, then catches and turns', () => {
    const s = createKartState();
    run(4, input({ throttle: 1 }), road, s);
    const yaw0 = s.yaw;
    const heading = () => Math.atan2(s.vx, s.vz);
    const h0 = heading();
    const slide = driftSlideTime(forwardSpeed(s));
    expect(slide).toBeGreaterThan(0.25); // longer at top speed...
    expect(driftSlideTime(TUNING.driftMinSpeed)).toBeLessThan(0.15); // ...short when slow
    run(slide * 0.5, input({ throttle: 1, steer: 0.4, drift: true }), road, s);
    expect(s.driftDir).toBe(1);
    const noseOut = yaw0 - s.yaw; // right = yaw decreasing
    const pathBend = h0 - heading();
    expect(noseOut).toBeGreaterThan(TUNING.driftSlideAngle * 0.4);
    expect(pathBend).toBeLessThan(noseOut * 0.25); // the path barely bends yet
    expect(s.driftSlide).toBeLessThan(1);
    run(0.6, input({ throttle: 1, steer: 0.4, drift: true }), road, s);
    expect(s.driftSlide).toBe(1);
    expect(h0 - heading()).toBeGreaterThan(0.3); // caught: now it turns
  });

  it('steering into the slide-in catches it sooner', () => {
    const catchTime = (steer: number) => {
      const s = createKartState();
      run(4, input({ throttle: 1 }), road, s);
      let t = 0;
      stepKart(s, input({ throttle: 1, steer: 1, drift: true }), road, DT);
      while (s.driftSlide < 1 && t < 2) {
        stepKart(s, input({ throttle: 1, steer, drift: true }), road, DT);
        t += DT;
      }
      return t;
    };
    expect(catchTime(1)).toBeLessThan(catchTime(0) * 0.8);
  });

  it('a held drift traces a similar circle at different speeds', () => {
    const radiusAt = (speed: number) => {
      const s = createKartState();
      s.vz = speed;
      s.driftDir = 1;
      const yaw0 = s.yaw;
      const t = 0.5;
      run(t, input({ throttle: speed > 25 ? 1 : 0.6, steer: 0, drift: true }), road, s);
      return (speed * t) / Math.abs(s.yaw - yaw0);
    };
    const slow = radiusAt(16);
    const fast = radiusAt(29);
    expect(Math.abs(slow - fast) / fast).toBeLessThan(0.3);
  });

  it('grip steering at top speed is too wide for a hairpin: lift or drift', () => {
    const r = TUNING.maxSpeed / gripYawRate(TUNING.maxSpeed);
    expect(r).toBeGreaterThan(22);
    expect(18 / gripYawRate(18)).toBeLessThan(12); // but nimble when slow
  });

  it('a stalled engine gives no drive until it clears', () => {
    const s = createKartState();
    s.stallTime = 0.5;
    run(0.45, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeLessThan(0.5);
    run(1, input({ throttle: 1 }), road, s);
    expect(forwardSpeed(s)).toBeGreaterThan(8);
  });
});
