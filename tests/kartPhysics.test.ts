import { describe, expect, it } from 'vitest';
import {
  addBoost, createKartState, driftRadius, forwardSpeed, gripYawRate, stepKart, TUNING, type KartInput, type StepEnv,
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
    run(0.2, input({ throttle: 1, steer: 1, drift: true }), road, a);
    run(0.2, input({ throttle: 1, steer: 1, drift: true }), road, b);
    run(1, input({ throttle: 1, steer: 1, drift: true }), road, a);
    run(1, input({ throttle: 1, steer: -1, drift: true }), road, b);
    expect(a.driftCharge).toBeGreaterThan(b.driftCharge * 1.5);
  });

  it('a drift picks its side after the hop, so a flick from one drift to the next goes the new way', () => {
    const s = createKartState();
    run(3, input({ throttle: 1 }), road, s);
    run(0.6, input({ throttle: 1, steer: -1, drift: true }), road, s);
    expect(s.driftDir).toBe(-1);
    run(DT, input({ throttle: 1, steer: -1 }), road, s);
    expect(s.driftDir).toBe(0);
    // DRIFT goes down while the stick is still on the old side...
    run(0.05, input({ throttle: 1, steer: -1, drift: true }), road, s);
    expect(s.driftDir).toBe(0);
    // ...and reaches the new side before the hop decides.
    run(0.15, input({ throttle: 1, steer: 1, drift: true }), road, s);
    expect(s.driftDir).toBe(1);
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

  it('drift boosts grow with the level: gentle at first, never more than a pad, so corner exits stay controllable', () => {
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
    const [l1, l2, l3] = [1, 2, 3].map((n) => peak((s) => addBoost(s, 1, TUNING.driftBoostStrengths[n])));
    const full = peak((s) => addBoost(s, 1));
    expect(l1).toBeGreaterThan(TUNING.maxSpeed * 1.15);
    expect(l1).toBeLessThan(full - 4);
    expect(l2).toBeGreaterThan(l1! + 1);
    expect(l3).toBeGreaterThan(l2! + 1);
    expect(l3).toBeLessThan(full);
  });

  describe('drift chains', () => {
    /** Drift one way to a level, let go, coast `gap` s; returns the boost event. */
    const drift = (s: ReturnType<typeof createKartState>, dir: 1 | -1, level: number, gap: number) => {
      for (let i = 0; i < 400 && s.driftLevel < level; i++) run(DT, input({ throttle: 1, steer: dir, drift: true }), road, s);
      const { events } = run(DT, input({ throttle: 1 }), road, s);
      const e = events.find((x) => x.type === 'boost');
      const strength = s.boostStrength;
      run(gap, input({ throttle: 1 }), road, s);
      return { chain: e?.type === 'boost' ? e.chain : undefined, strength };
    };
    const rolling = () => run(3, input({ throttle: 1 })).s;

    it('a drift linked to the last one boosts harder, up to x3, and stays under the X2 pink', () => {
      const s = rolling();
      const links = [drift(s, 1, 2, 0.3), drift(s, -1, 2, 0.3), drift(s, 1, 2, 0.3), drift(s, -1, 3, 0.3)];
      expect(links.map((l) => l.chain)).toEqual([0, 1, 2, 2]);
      expect(links[1]!.strength).toBeGreaterThan(links[0]!.strength);
      expect(links[2]!.strength).toBeGreaterThan(links[1]!.strength);
      for (const l of links) expect(l.strength).toBeLessThan(1.1);
    });

    it('breaks after a pause, and level 1 drifts add nothing to it', () => {
      const s = rolling();
      drift(s, 1, 2, TUNING.driftChainWindow + 0.2);
      expect(drift(s, -1, 2, 1.3).chain).toBe(0);
      const small = drift(s, 1, 1, 0.3);
      expect(small.chain).toBe(0);
      expect(small.strength).toBeCloseTo(TUNING.driftBoostStrengths[1]);
    });

    it('any other boost puts the big flames out', () => {
      const s = rolling();
      drift(s, 1, 2, 0.1);
      drift(s, -1, 2, 0.1);
      expect(s.boostChain).toBe(1);
      addBoost(s, 1);
      expect(s.boostChain).toBe(0);
    });
  });

  it('snaking: zigzag drifts down a straight never beat driving straight on most of the road', () => {
    const N = 60 * 14;
    let best = 0;
    for (let hold = -1; hold <= 1; hold += 0.125) {
      for (const level of [1, 2, 3]) for (const turned of [-0.2, 0, 0.2, 0.4, 0.6]) {
        const s = createKartState();
        s.vz = TUNING.maxSpeed;
        let dir = 1;
        const xs: number[] = [];
        let from = 0;
        for (let i = 0; i < N; i++) {
          if (i === 240) from = s.z;
          const go = s.driftDir === 0;
          const off = !go && s.driftLevel >= level && -s.yaw * s.driftDir > turned;
          if (off) dir = -s.driftDir;
          const nudge = Math.max(-0.25, Math.min(0.25, s.x * 0.03 + s.yaw * 0.25));
          const steer = go ? dir * Math.max(0.35, Math.abs(dir * 0.7 + nudge)) : off ? dir * 0.7 + nudge : s.driftDir * hold + nudge;
          stepKart(s, input({ throttle: 1, steer: Math.max(-1, Math.min(1, steer)), drift: !off }), road, DT);
          s.x += s.vx * DT;
          s.z += s.vz * DT;
          if (i >= 240) xs.push(s.x);
        }
        // a steady creep to one side is easy to steer out, so only the zigzag's own width counts
        const n = xs.length;
        const slope = (xs.slice(n / 2).reduce((a, b) => a + b, 0) - xs.slice(0, n / 2).reduce((a, b) => a + b, 0)) / (n / 2) / (n / 2);
        const flat = xs.map((x, i) => x - slope * i);
        const width = (Math.max(...flat) - Math.min(...flat)) / 2;
        if (width < 7) best = Math.max(best, (s.z - from) / ((N - 240) * DT));
      }
    }
    expect(best).toBeLessThan(TUNING.maxSpeed * 1.02);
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
