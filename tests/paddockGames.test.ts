import { describe, expect, it } from 'vitest';
import { airTime, PaddockGames, type KartSample, type PaddockEvent } from '../src/paddock/games';
import { PADDOCK_SPOTS, RAMP } from '../src/track/paddock';

const DT = 1 / 60;
const S = PADDOCK_SPOTS;

function sample(x: number, z: number, yaw: number, speed: number, drifting = false): KartSample {
  return { x, z, yaw, vx: Math.sin(yaw) * speed, vz: Math.cos(yaw) * speed, speed, drifting, driftLevel: drifting ? 1 : 0 };
}

/** Drive in a straight line from a to b at `speed`, `zAt` bending the line (slalom). */
function drive(g: PaddockGames, from: [number, number], to: [number, number], speed: number, opts: { drifting?: boolean; zAt?: (x: number) => number } = {}): PaddockEvent[] {
  const [ax, az] = from;
  const [bx, bz] = to;
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az);
  const steps = Math.ceil(len / (speed * DT));
  const out: PaddockEvent[] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const x = ax + (bx - ax) * f;
    const z = opts.zAt ? opts.zAt(x) : az + (bz - az) * f;
    out.push(...g.step(DT, sample(x, z, yaw, speed, opts.drifting), false));
  }
  return out;
}

function idle(g: PaddockGames, at: [number, number], seconds: number): PaddockEvent[] {
  const out: PaddockEvent[] = [];
  for (let i = 0; i < seconds / DT; i++) out.push(...g.step(DT, sample(at[0], at[1], Math.PI / 2, 0), false));
  return out;
}

const texts = (ev: PaddockEvent[]) => ev.flatMap((e) => (e.type === 'callout' || e.type === 'toast' ? [e.text] : []));

describe('Paddock games', () => {
  it('drift chain: drifts close together multiply, a best is saved when the chain ends', () => {
    const g = new PaddockGames();
    drive(g, [20, -10], [40, -10], 25, { drifting: true });
    expect(g.chainMult).toBe(1);
    drive(g, [40, -10], [45, -10], 25);
    drive(g, [45, -10], [65, -10], 25, { drifting: true });
    expect(g.chainMult).toBe(2);
    expect(g.driftText).toMatch(/x2$/);
    const ev = idle(g, [65, -10], 2);
    expect(texts(ev).some((t) => t.startsWith('BEST DRIFT'))).toBe(true);
    expect(g.bests.drift).toBeGreaterThan(0);
    expect(g.driftText).toBeNull();
  });

  it('a wall hit loses the chain', () => {
    const g = new PaddockGames();
    drive(g, [20, -10], [40, -10], 25, { drifting: true });
    const ev = g.step(DT, sample(40, -10, Math.PI / 2, 10), true);
    expect(texts(ev)).toContain('CHAIN LOST');
    expect(g.bests.drift).toBe(0);
  });

  it('the pond jump: boost speed clears it, top speed without a boost splashes in', () => {
    const ramp = S.ramps.find((r) => r.gap && r.yaw > 0)!;
    const lip = ramp.x + RAMP.length / 2;
    for (const [speed, want] of [[48, 'SENT IT!'], [37.5, 'SPLASH!']] as const) {
      const g = new PaddockGames();
      const ev = drive(g, [ramp.x - 20, ramp.z], [lip + speed * airTime(speed) + 2, ramp.z], speed);
      expect(texts(ev)).toContain(want);
    }
  });

  it('the kart rises up a ramp and flies off it', () => {
    const g = new PaddockGames();
    const ramp = S.ramps[2]!;
    drive(g, [ramp.x - 10, ramp.z], [ramp.x + 1, ramp.z], 30);
    expect(g.height).toBeGreaterThan(0.5);
    drive(g, [ramp.x + 1, ramp.z], [ramp.x + 8, ramp.z], 30);
    expect(g.airborne).toBe(true);
    expect(g.height).toBeGreaterThan(RAMP.height);
  });

  it('slalom: a clean weave posts a time, a wrong side costs a second', () => {
    const sl = S.slalom;
    // left of the first cone (heading +X, left is -Z), then alternate
    const weave = (x: number) => sl.z - 3 * Math.cos(((x - sl.cones[0]!) / 10) * Math.PI);
    const g = new PaddockGames();
    const ev = drive(g, [sl.startX - 10, sl.z - 3], [sl.endX + 5, sl.z - 3], 15, { zAt: weave });
    expect(g.bests.slalom).not.toBeNull();
    expect(g.slalom).toBeNull();
    expect(texts(ev).some((t) => t.endsWith('BEST!'))).toBe(true);
    const clean = g.bests.slalom!;

    const g2 = new PaddockGames();
    drive(g2, [sl.startX - 10, sl.z - 3], [sl.endX + 5, sl.z - 3], 15, { zAt: (x) => weave(x) * -1 + 2 * sl.z });
    expect(g2.bests.slalom!).toBeGreaterThanOrEqual(clean + 8 * 1000 - 50);
  });

  it('drift zone: one long drift inside the zone scores its length', () => {
    const z = S.driftZone;
    const g = new PaddockGames();
    drive(g, [z.x - 20, z.z], [z.x + 20, z.z], 20, { drifting: true });
    idle(g, [z.x + 20, z.z], 0.1);
    expect(g.bests.driftZone).toBeGreaterThan(1.5);
  });

  it('parking: through the gate fast, stop dead in the box for gold', () => {
    const p = S.parking;
    const g = new PaddockGames();
    drive(g, [p.gateX - 10, p.z], [p.box.x, p.z], 20);
    const ev = idle(g, [p.box.x, p.z], 1);
    expect(texts(ev)).toContain('GOLD PARK!');
    expect(g.bests.parking).toBeLessThan(0.1);
  });

  it('bowling: through the head pin at speed is a strike', () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const g = new PaddockGames(undefined, rand);
    const b = S.bowling;
    const ev = [...drive(g, [b.x - 30, b.z], [b.x + 8, b.z], 30), ...idle(g, [b.x + 8, b.z], 3)];
    const down = g.pins.filter((p) => p.state !== 'standing').length;
    expect(down).toBeGreaterThanOrEqual(7);
    if (down === 10) expect(texts(ev)).toContain('STRIKE!');
    else expect(texts(ev)).toContain(`${down} pins!`);
  });

  it('driving at the loop says it is coming soon', () => {
    const l = S.loop;
    const g = new PaddockGames();
    const ev = drive(g, [l.x + 30, l.z], [l.x + 6, l.z], 20);
    expect(texts(ev).some((t) => t.includes('KART RACER 4'))).toBe(true);
  });
});
