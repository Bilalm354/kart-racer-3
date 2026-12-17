import { inRect, PADDOCK_SPOTS, RAMP, type Ramp } from '../track/paddock';

/**
 * Everything to do on the Paddock (docs/paddock-plan.md): the drift meter,
 * donuts, ramp jumps over the pond, bowling, the loop sign and three mini
 * games started by driving through their gate. Pure logic, no three.js or
 * DOM: it reads the player's kart each sim step and answers with events the
 * glue turns into callouts, sounds and effects. Practice isn't recorded, so
 * none of this has to be bit-exact.
 */

export interface KartSample {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  /** signed speed along the kart's heading */
  speed: number;
  drifting: boolean;
  driftLevel: number;
}

export type PaddockSound = 'boost' | 'lap' | 'best' | 'pickup' | 'bump' | 'hop' | 'click' | 'finish';

export type PaddockEvent =
  | { type: 'callout'; text: string; size: 'big' | 'small'; ms: number }
  | { type: 'toast'; text: string; ms: number }
  | { type: 'sound'; sound: PaddockSound }
  | { type: 'splash'; x: number; z: number }
  | { type: 'confetti' }
  /** a best changed: save it and redraw the signs */
  | { type: 'best' };

export interface PaddockBests {
  /** the biggest drift chain */
  drift: number;
  /** most donuts in one spin */
  donuts: number;
  /** slalom time, ms (penalties in) */
  slalom: number | null;
  /** longest single drift in the drift zone, seconds */
  driftZone: number;
  /** closest park, metres from the box's centre */
  parking: number | null;
  strikes: number;
}

export const NO_BESTS: PaddockBests = { drift: 0, donuts: 0, slalom: null, driftZone: 0, parking: null, strikes: 0 };

export const DRIFT_CHAIN_GAP = 1.5;
export const MAX_MULT = 5;
/** jump time per m/s of take-off speed: flight distance grows with speed squared */
export const AIR_PER_SPEED = 0.0175;
const AIR_GRAVITY = 40;
export const SLALOM_PENALTY_MS = 1000;
const TAU = Math.PI * 2;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const fmtInt = (n: number) => Math.round(n).toLocaleString('en-GB');
export const fmtSeconds = (ms: number) => (ms / 1000).toFixed(2);

export interface Pin {
  x: number;
  z: number;
  y: number;
  vx: number;
  vy: number;
  vz: number;
  /** how far it has toppled, 0 standing .. PI/2 lying */
  tilt: number;
  /** which way it falls */
  heading: number;
  state: 'standing' | 'flying' | 'down';
}

export interface Cone {
  x: number;
  z: number;
  y: number;
  vx: number;
  vy: number;
  vz: number;
  tilt: number;
  heading: number;
  knocked: boolean;
}

/** The ten pins, head pin first, rows opening toward +X. */
export function rackPins(): Pin[] {
  const b = PADDOCK_SPOTS.bowling;
  const pins: Pin[] = [];
  for (let row = 0; row < 4; row++) {
    for (let j = 0; j <= row; j++) {
      pins.push({ x: b.x + row * 1.3, z: b.z + (j - row / 2) * 1.25, y: 0, vx: 0, vy: 0, vz: 0, tilt: 0, heading: 0, state: 'standing' });
    }
  }
  return pins;
}

function rackCones(): Cone[] {
  const s = PADDOCK_SPOTS.slalom;
  return s.cones.map((x) => ({ x, z: s.z, y: 0, vx: 0, vy: 0, vz: 0, tilt: 0, heading: 0, knocked: false }));
}

/** Ramp-local coordinates: distance along its heading from its middle, and to the side. */
export function rampLocal(r: Ramp, x: number, z: number): { along: number; lat: number } {
  const dx = Math.sin(r.yaw);
  const dz = Math.cos(r.yaw);
  return { along: (x - r.x) * dx + (z - r.z) * dz, lat: (x - r.x) * -dz + (z - r.z) * dx };
}

/** How long a jump off a ramp lasts at this take-off speed, seconds. */
export function airTime(speed: number): number {
  return Math.max(0.3, Math.min(1.1, AIR_PER_SPEED * speed));
}

export class PaddockGames {
  bests: PaddockBests;
  private time = 0;
  private prev: KartSample | null = null;

  // drift meter
  chainPoints = 0;
  chainMult = 0;
  private driftTime = 0;
  private chainGap = 0;

  // donuts
  private spin = 0;
  private spinDir = 0;
  donutStreak = 0;
  private offPad = 0;

  // jumps
  airborne = false;
  /** seconds into the jump, and how long it lasts */
  airT = 0;
  airDur = 0;
  private airVy = 0;
  private airY0 = 0;
  private airFrom: Ramp | null = null;
  private airStartX = 0;
  /** the kart's height for drawing: up a ramp or in the air (the sim stays flat) */
  height = 0;
  inPond = false;

  // bowling
  pins: Pin[] = rackPins();
  private bowlAt: number | null = null;
  private bowlScored = false;

  // slalom
  cones: Cone[] = rackCones();
  slalom: { t: number; next: number; penalties: number } | null = null;
  private conesResetAt: number | null = null;

  // drift zone
  zoneDrift: number | null = null;

  // parking
  parking: { t: number; still: number } | null = null;

  private loopShown = -99;

  constructor(bests: PaddockBests = NO_BESTS, private readonly rand: () => number = Math.random) {
    this.bests = { ...NO_BESTS, ...bests };
  }

  step(dt: number, k: KartSample, bumped: boolean): PaddockEvent[] {
    const ev: PaddockEvent[] = [];
    this.time += dt;
    const prev = this.prev ?? k;
    this.driftMeter(dt, k, bumped, ev);
    this.donuts(dt, prev, k, ev);
    this.jumps(dt, prev, k, ev);
    this.bowling(dt, k, ev);
    this.slalomGame(dt, prev, k, ev);
    this.driftZoneGame(dt, k, ev);
    this.parkingGame(dt, prev, k, ev);
    this.loopSign(k, ev);
    this.prev = { ...k };
    return ev;
  }

  /** "1,240 x3" while a chain is going, else null */
  get driftText(): string | null {
    if (this.chainMult === 0) return null;
    return `${fmtInt(this.chainPoints)}${this.chainMult > 1 ? ` x${this.chainMult}` : ''}`;
  }

  /** the mini game running, for the HUD */
  get gameText(): string | null {
    if (this.slalom) {
      const pen = this.slalom.penalties ? ` +${this.slalom.penalties}` : '';
      return `Slalom ${fmtSeconds(this.slalom.t * 1000)}${pen} · cone ${Math.min(this.slalom.next + 1, this.cones.length)}/${this.cones.length}`;
    }
    if (this.zoneDrift !== null) return `Drift zone ${this.zoneDrift.toFixed(1)} s`;
    if (this.parking) return 'Parking: stop in the box!';
    return null;
  }

  // ------------------------------------------------------------ drift meter

  private driftMeter(dt: number, k: KartSample, bumped: boolean, ev: PaddockEvent[]) {
    if (bumped && this.chainMult > 0) {
      ev.push({ type: 'callout', text: 'CHAIN LOST', size: 'small', ms: 900 });
      ev.push({ type: 'sound', sound: 'bump' });
      this.resetChain();
      return;
    }
    if (k.drifting && !this.airborne) {
      if (this.driftTime === 0) {
        // a new drift: the chain's multiplier goes up if the last one ended just now
        this.chainMult = Math.min(MAX_MULT, this.chainMult + 1);
      }
      this.driftTime += dt;
      this.chainGap = DRIFT_CHAIN_GAP;
      this.chainPoints += Math.abs(k.speed) * dt * 10 * (1 + 0.5 * k.driftLevel) * this.chainMult;
      return;
    }
    if (this.driftTime > 0) {
      // a flick under a third of a second doesn't build the multiplier
      if (this.driftTime < 0.3) this.chainMult = Math.max(1, this.chainMult - 1);
      this.driftTime = 0;
    }
    if (this.chainMult === 0) return;
    this.chainGap -= dt;
    if (this.chainGap > 0) return;
    const score = Math.round(this.chainPoints);
    if (score > this.bests.drift && score >= 200) {
      this.bests.drift = score;
      ev.push({ type: 'callout', text: `BEST DRIFT ${fmtInt(score)}!`, size: 'small', ms: 1500 });
      ev.push({ type: 'sound', sound: 'best' });
      ev.push({ type: 'best' });
    } else if (score >= 200) {
      ev.push({ type: 'toast', text: `Drift ${fmtInt(score)}`, ms: 1200 });
    }
    this.resetChain();
  }

  private resetChain() {
    this.chainPoints = 0;
    this.chainMult = 0;
    this.chainGap = 0;
    this.driftTime = 0;
  }

  // ------------------------------------------------------------ donuts

  private donuts(dt: number, prev: KartSample, k: KartSample, ev: PaddockEvent[]) {
    const d = PADDOCK_SPOTS.donut;
    const onPad = Math.hypot(k.x - d.x, k.z - d.z) < d.r + 3;
    if (!onPad || !k.drifting) {
      this.offPad += dt;
      this.spin = 0;
      if (this.offPad > 1.2 && this.donutStreak > 0) this.donutStreak = 0;
      return;
    }
    this.offPad = 0;
    const turn = wrapAngle(k.yaw - prev.yaw);
    const dir = Math.sign(turn);
    if (dir !== 0 && dir !== this.spinDir) {
      this.spinDir = dir;
      this.spin = 0;
    }
    this.spin += Math.abs(turn);
    if (this.spin < TAU) return;
    this.spin -= TAU;
    this.donutStreak++;
    ev.push({ type: 'callout', text: this.donutStreak > 1 ? `DONUT x${this.donutStreak}` : 'DONUT!', size: 'big', ms: 900 });
    ev.push({ type: 'sound', sound: 'pickup' });
    if (this.donutStreak > this.bests.donuts) {
      this.bests.donuts = this.donutStreak;
      ev.push({ type: 'best' });
    }
  }

  // ------------------------------------------------------------ ramps and the pond

  private jumps(dt: number, prev: KartSample, k: KartSample, ev: PaddockEvent[]) {
    const pond = PADDOCK_SPOTS.pond;
    if (this.airborne) {
      this.airT += dt;
      if (this.airT < this.airDur) {
        this.height = Math.max(0, this.airY0 + this.airVy * this.airT - (AIR_GRAVITY / 2) * this.airT * this.airT);
        return;
      }
      this.airborne = false;
      this.height = 0;
      const from = this.airFrom;
      const wet = inRect(pond, k.x, k.z, -0.6);
      ev.push({ type: 'sound', sound: 'hop' });
      if (wet) {
        this.inPond = true;
        ev.push({ type: 'splash', x: k.x, z: k.z });
        ev.push({ type: 'callout', text: 'SPLASH!', size: 'big', ms: 1000 });
        if (from?.gap) ev.push({ type: 'toast', text: 'So close! Boost into the ramp to clear the pond', ms: 2400 });
      } else if (from?.gap && Math.sign(k.x - pond.x) !== Math.sign(this.airStartX - pond.x)) {
        ev.push({ type: 'callout', text: 'SENT IT!', size: 'big', ms: 1400 });
        ev.push({ type: 'sound', sound: 'finish' });
        ev.push({ type: 'confetti' });
      } else if (this.airDur > 0.75) {
        ev.push({ type: 'callout', text: 'BIG AIR!', size: 'small', ms: 900 });
      }
      return;
    }
    // driving into the pond
    const wet = inRect(pond, k.x, k.z, -0.6);
    if (wet && !this.inPond) {
      ev.push({ type: 'splash', x: k.x, z: k.z });
      ev.push({ type: 'sound', sound: 'bump' });
    }
    this.inPond = wet;
    // up a ramp, and off its lip
    let height = 0;
    for (const r of PADDOCK_SPOTS.ramps) {
      const a = rampLocal(r, k.x, k.z);
      const half = RAMP.length / 2;
      if (Math.abs(a.lat) > RAMP.halfWidth) continue;
      const along = rampLocal(r, prev.x, prev.z).along;
      const vAlong = k.vx * Math.sin(r.yaw) + k.vz * Math.cos(r.yaw);
      if (along < half && a.along >= half && vAlong > 6) {
        this.takeOff(r, vAlong, k);
        ev.push({ type: 'sound', sound: 'boost' });
        return;
      }
      if (a.along > -half && a.along < half) height = Math.max(height, RAMP.height * ((a.along + half) / RAMP.length));
    }
    this.height = height;
  }

  private takeOff(r: Ramp, speed: number, k: KartSample) {
    this.airborne = true;
    this.airT = 0;
    this.airDur = airTime(speed);
    this.airY0 = RAMP.height;
    // lands back at 0 when the time is up
    this.airVy = ((AIR_GRAVITY / 2) * this.airDur * this.airDur - this.airY0) / this.airDur;
    this.airFrom = r;
    this.airStartX = k.x;
    this.height = RAMP.height;
  }

  // ------------------------------------------------------------ bowling

  private bowling(dt: number, k: KartSample, ev: PaddockEvent[]) {
    const kartSpeed = Math.hypot(k.vx, k.vz);
    for (const p of this.pins) {
      if (p.state === 'standing' && !this.airborne && kartSpeed > 3 && Math.hypot(p.x - k.x, p.z - k.z) < 1.15) {
        this.knock(p, k.vx * 0.9, k.vz * 0.9);
      }
    }
    // flying pins take their neighbours with them
    for (const p of this.pins) {
      if (p.state !== 'flying') continue;
      for (const q of this.pins) {
        if (q.state === 'standing' && Math.hypot(p.x - q.x, p.z - q.z) < 0.75) this.knock(q, p.vx * 0.7, p.vz * 0.7);
      }
    }
    for (const p of this.pins) fly(p, dt);
    if (this.bowlAt === null) return;
    const since = this.time - this.bowlAt;
    if (!this.bowlScored && since > 2.5) {
      this.bowlScored = true;
      const down = this.pins.filter((p) => p.state !== 'standing').length;
      if (down === this.pins.length) {
        this.bests.strikes++;
        ev.push({ type: 'callout', text: 'STRIKE!', size: 'big', ms: 1500 });
        ev.push({ type: 'sound', sound: 'finish' });
        ev.push({ type: 'confetti' });
        ev.push({ type: 'best' });
      } else {
        ev.push({ type: 'toast', text: `${down} pin${down === 1 ? '' : 's'}!`, ms: 1300 });
      }
    }
    if (since > 6 && Math.hypot(k.x - PADDOCK_SPOTS.bowling.x, k.z - PADDOCK_SPOTS.bowling.z) > 8) {
      this.pins = rackPins();
      this.bowlAt = null;
      this.bowlScored = false;
    }
  }

  private knock(p: Pin | Cone, vx: number, vz: number) {
    const r = this.rand;
    const side = (r() - 0.5) * 4;
    const sp = Math.hypot(vx, vz) || 1;
    p.vx = vx + (-vz / sp) * side;
    p.vz = vz + (vx / sp) * side;
    p.vy = 4 + r() * 4;
    p.heading = Math.atan2(p.vx, p.vz);
    if ('state' in p) {
      p.state = 'flying';
      if (this.bowlAt === null) this.bowlAt = this.time;
    } else p.knocked = true;
  }

  // ------------------------------------------------------------ slalom

  private slalomGame(dt: number, prev: KartSample, k: KartSample, ev: PaddockEvent[]) {
    const s = PADDOCK_SPOTS.slalom;
    for (const c of this.cones) if (c.knocked) fly(c, dt);
    if (!this.slalom && this.conesResetAt !== null && this.time > this.conesResetAt) {
      this.cones = rackCones();
      this.conesResetAt = null;
    }
    const inLane = Math.abs(k.z - s.z) < 7;
    if (!this.slalom) {
      if (inLane && prev.x < s.startX && k.x >= s.startX && k.vx > 0) {
        this.slalom = { t: 0, next: 0, penalties: 0 };
        this.cones = rackCones();
        this.conesResetAt = null;
        ev.push({ type: 'toast', text: 'Slalom! Weave the cones', ms: 1500 });
        ev.push({ type: 'sound', sound: 'click' });
      }
      return;
    }
    const g = this.slalom;
    g.t += dt;
    for (const c of this.cones) {
      if (!c.knocked && Math.hypot(c.x - k.x, c.z - k.z) < 1.3) {
        this.knock(c, k.vx * 0.8, k.vz * 0.8);
        g.penalties++;
        ev.push({ type: 'toast', text: '+1 s: cone hit', ms: 900 });
        ev.push({ type: 'sound', sound: 'bump' });
      }
    }
    while (g.next < s.cones.length && prev.x < s.cones[g.next]! && k.x >= s.cones[g.next]!) {
      // heading +X, left is -Z: the first cone is passed on the left, then they alternate
      const want = g.next % 2 === 0 ? -1 : 1;
      if (Math.sign(k.z - s.z) !== want) {
        g.penalties++;
        ev.push({ type: 'toast', text: '+1 s: wrong side', ms: 900 });
      }
      g.next++;
    }
    if (g.next >= s.cones.length && prev.x < s.endX && k.x >= s.endX) {
      const ms = Math.round(g.t * 1000) + g.penalties * SLALOM_PENALTY_MS;
      const best = this.bests.slalom === null || ms < this.bests.slalom;
      if (best) {
        this.bests.slalom = ms;
        ev.push({ type: 'best' });
      }
      ev.push({ type: 'callout', text: best ? `${fmtSeconds(ms)} BEST!` : fmtSeconds(ms), size: 'big', ms: 1500 });
      ev.push({ type: 'sound', sound: best ? 'best' : 'lap' });
      if (best) ev.push({ type: 'confetti' });
      this.endSlalom();
      return;
    }
    if (Math.abs(k.z - s.z) > 25 || k.x < s.startX - 5 || g.t > 40) {
      ev.push({ type: 'toast', text: 'Slalom off: try the gate again', ms: 1600 });
      this.endSlalom();
    }
  }

  private endSlalom() {
    this.slalom = null;
    this.conesResetAt = this.time + 3;
  }

  // ------------------------------------------------------------ drift zone

  private driftZoneGame(dt: number, k: KartSample, ev: PaddockEvent[]) {
    const inside = inRect(PADDOCK_SPOTS.driftZone, k.x, k.z);
    if (inside && k.drifting) {
      this.zoneDrift = (this.zoneDrift ?? 0) + dt;
      return;
    }
    if (this.zoneDrift === null) return;
    const s = Math.round(this.zoneDrift * 10) / 10;
    this.zoneDrift = null;
    if (s < 1) return;
    if (s > this.bests.driftZone) {
      this.bests.driftZone = s;
      ev.push({ type: 'callout', text: `${s.toFixed(1)} s BEST!`, size: 'big', ms: 1400 });
      ev.push({ type: 'sound', sound: 'best' });
      ev.push({ type: 'best' });
    } else {
      ev.push({ type: 'toast', text: `Drift zone: ${s.toFixed(1)} s`, ms: 1400 });
    }
  }

  // ------------------------------------------------------------ parking

  private parkingGame(dt: number, prev: KartSample, k: KartSample, ev: PaddockEvent[]) {
    const p = PADDOCK_SPOTS.parking;
    if (!this.parking) {
      if (Math.abs(k.z - p.z) < 7 && prev.x < p.gateX && k.x >= p.gateX && k.vx > 0) {
        if (k.vx < 12) {
          ev.push({ type: 'toast', text: 'Parking: hit the gate faster!', ms: 1500 });
          return;
        }
        this.parking = { t: 0, still: 0 };
        ev.push({ type: 'sound', sound: 'click' });
      }
      return;
    }
    const g = this.parking;
    g.t += dt;
    if (k.x > p.box.x + 25 || Math.abs(k.z - p.z) > 25 || g.t > 12) {
      ev.push({ type: 'toast', text: k.x > p.box.x ? 'Overshot! Try the gate again' : 'Parking off', ms: 1500 });
      this.parking = null;
      return;
    }
    g.still = Math.abs(k.speed) < 0.6 ? g.still + dt : 0;
    if (g.still < 0.35 || g.t < 0.5) return;
    this.parking = null;
    const dist = Math.hypot(k.x - p.box.x, k.z - p.box.z);
    // nose in or reversed in both count
    const yawErr = Math.abs(wrapAngle(2 * (k.yaw - Math.PI / 2))) / 2;
    const deg = (yawErr * 180) / Math.PI;
    const medal = dist < 0.6 && deg < 12 ? 'GOLD' : dist < 1.5 && deg < 25 ? 'SILVER' : dist < 3 ? 'BRONZE' : null;
    if (!medal) {
      ev.push({ type: 'toast', text: `Missed by ${dist.toFixed(1)} m`, ms: 1500 });
      return;
    }
    const best = this.bests.parking === null || dist < this.bests.parking;
    if (best) {
      this.bests.parking = Math.round(dist * 100) / 100;
      ev.push({ type: 'best' });
    }
    ev.push({ type: 'callout', text: `${medal} PARK!`, size: 'big', ms: 1500 });
    ev.push({ type: 'toast', text: `${dist.toFixed(2)} m off${best ? ' · best!' : ''}`, ms: 1600 });
    ev.push({ type: 'sound', sound: medal === 'GOLD' ? 'finish' : 'lap' });
    if (medal === 'GOLD') ev.push({ type: 'confetti' });
  }

  // ------------------------------------------------------------ the loop

  private loopSign(k: KartSample, ev: PaddockEvent[]) {
    const l = PADDOCK_SPOTS.loop;
    if (k.x < l.x + 9 && k.x > l.x - 8 && Math.abs(k.z - l.z) < 6 && k.vx < -3 && this.time - this.loopShown > 6) {
      this.loopShown = this.time;
      ev.push({ type: 'callout', text: 'LOOPS: COMING IN KART RACER 4', size: 'small', ms: 2200 });
    }
  }
}

/** A knocked pin or cone: flies, falls, tips over and lies there. */
function fly(p: Pin | Cone, dt: number) {
  const moving = 'state' in p ? p.state === 'flying' : p.knocked && (p.y > 0 || p.vy !== 0 || p.vx !== 0 || p.vz !== 0);
  if (!moving) return;
  p.vy -= 20 * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  p.tilt = Math.min(Math.PI / 2, p.tilt + dt * 8);
  if (p.y <= 0) {
    p.y = 0;
    if (p.vy < -3) {
      p.vy *= -0.3;
      p.vx *= 0.6;
      p.vz *= 0.6;
    } else {
      p.vx = p.vy = p.vz = 0;
      p.tilt = Math.PI / 2;
      if ('state' in p) p.state = 'down';
    }
  }
}
