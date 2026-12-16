import { Color, type Vector3 } from 'three';
import { COMBO_PINK, COMBO_PURPLE, DRIFT_COLORS, type ParticleSystem, type SkidMarks } from './effects';
import type { KartModel } from './kartModel';
import type { KartState } from '../sim/kartPhysics';
import type { Racer } from '../sim/raceSim';
import type { TrackDef } from '../track/tracks';

export interface RaceEffectsHost {
  /** where the camera is: far karts and boxes get no particles */
  cameraPosition(): Vector3;
  /** the track being raced (road width, dust colour) */
  trackDef(): TrackDef;
  /** boost boxes of the current race */
  boxes(): readonly { x: number; z: number }[];
}

const STALL_SMOKE = new Color(0x55585f);
const CONFETTI = [0xffd23f, 0xff4d4d, 0x46b4ff, 0x36c275, 0xd36bff, 0xffffff].map((c) => new Color(c));

/** Sparks, smoke, tyre marks and confetti drawn from the karts' state. Looks only, nothing here touches the sim. */
export class RaceEffects {
  private readonly dust = new Color();

  constructor(
    private readonly sparks: ParticleSystem,
    private readonly smoke: ParticleSystem,
    private readonly skids: SkidMarks,
    private readonly host: RaceEffectsHost,
  ) {}

  emitEffects(racer: Racer, v: KartState, model: KartModel, dt: number) {
    // Skip particles for karts far from the camera; they'd be a few pixels.
    const cam = this.host.cameraPosition();
    const far = Math.hypot(v.x - cam.x, v.z - cam.z) > 90;
    const angle = v.yaw - model.driftAngle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const toWorld = (lx: number, ly: number, lz: number) => ({
      x: v.x + lx * cos + lz * sin,
      y: v.y + ly,
      z: v.z - lx * sin + lz * cos,
    });
    const speed = Math.hypot(v.vx, v.vz);
    const back = { x: -Math.sin(v.yaw), z: -Math.cos(v.yaw) };
    const r = Math.random;

    // Drift sparks + tyre marks
    const drifting = v.driftDir !== 0 && v.grounded;
    model.rearWheels.forEach((w, i) => {
      const p = toWorld(w.x, 0.1, w.z);
      this.skids.add(racer.index * 2 + i, drifting ? p : null);
      if (!drifting || far) return;
      const count = Math.round((v.driftLevel > 0 ? 70 : 35) * dt + r() * 0.6);
      for (let n = 0; n < count; n++) {
        const vx = back.x * (2 + r() * 3) + (r() - 0.5) * 3;
        const vz = back.z * (2 + r() * 3) + (r() - 0.5) * 3;
        if (v.driftLevel > 0) {
          this.sparks.emit(p.x, p.y + 0.1, p.z, vx, 2 + r() * 3, vz, DRIFT_COLORS[v.driftLevel], 0.22 + r() * 0.12, 0.25 + r() * 0.2);
        } else {
          this.smoke.emit(p.x, p.y + 0.2, p.z, vx * 0.4, 0.6 + r(), vz * 0.4, DRIFT_COLORS[0], 0.7 + r() * 0.5, 0.5 + r() * 0.3);
        }
      }
    });
    if (far) return;

    // Stalled engine: puffs of dark smoke
    if (v.stallTime > 0) {
      for (const e of model.exhausts) {
        if (r() > dt * 14) continue;
        const p = toWorld(e.x, e.y, e.z - 0.3);
        this.smoke.emit(p.x, p.y, p.z, back.x * 1.5 + (r() - 0.5), 1 + r(), back.z * 1.5 + (r() - 0.5), STALL_SMOKE, 0.6 + r() * 0.4, 0.7);
      }
    }

    // Boost exhaust
    if (v.boostPower > 0.1) {
      // x2 / x3 item combos burn pink / purple
      const color = v.boostStrength > 1.3 ? COMBO_PURPLE : v.boostStrength > 1.1 ? COMBO_PINK : v.boostTime > 0.8 ? DRIFT_COLORS[1] : DRIFT_COLORS[2];
      for (const e of model.exhausts) {
        const p = toWorld(e.x, e.y, e.z - 0.6);
        for (let n = 0; n < 2; n++) {
          this.sparks.emit(
            p.x, p.y, p.z,
            back.x * 6 + (r() - 0.5), (r() - 0.2) * 1.5, back.z * 6 + (r() - 0.5),
            color, 0.35 + r() * 0.2, 0.18 + r() * 0.1,
          );
        }
      }
    }

    // Dust off the road
    const def = this.host.trackDef();
    if (Math.abs(racer.proj.lateral) > def.width / 2 + 0.6 && speed > 4) {
      const dust = this.dust.setHex(def.palette.dust ?? 0xb9a77a);
      for (const w of model.rearWheels) {
        if (r() > speed * dt * 1.2) continue;
        const p = toWorld(w.x, 0.15, w.z);
        this.smoke.emit(p.x, p.y, p.z, back.x * 2 + (r() - 0.5), 0.8 + r(), back.z * 2 + (r() - 0.5), dust, 0.9 + r() * 0.5, 0.6);
      }
    }
  }

  /** A pop of colour where a boost box was taken. */
  boxBurst(i: number) {
    const b = this.host.boxes()[i];
    if (!b) return;
    const cam = this.host.cameraPosition();
    if (Math.hypot(b.x - cam.x, b.z - cam.z) > 120) return;
    const r = Math.random;
    for (let n = 0; n < 40; n++) {
      const a = r() * Math.PI * 2;
      const c = CONFETTI[n % CONFETTI.length]!;
      this.sparks.emit(b.x, 1.3, b.z, Math.cos(a) * (3 + r() * 5), 2 + r() * 5, Math.sin(a) * (3 + r() * 5), c, 0.3 + r() * 0.2, 0.4 + r() * 0.3);
    }
  }

  /** Confetti fountain over the kart for a podium finish (the caller counts its time down). */
  confetti(v: KartState, dt: number) {
    const r = Math.random;
    const count = Math.round(140 * dt + r());
    for (let i = 0; i < count; i++) {
      const c = CONFETTI[Math.floor(r() * CONFETTI.length)]!;
      const a = r() * Math.PI * 2;
      this.sparks.emit(v.x, v.y + 2, v.z, Math.cos(a) * (2 + r() * 4), 7 + r() * 6, Math.sin(a) * (2 + r() * 4), c, 0.35 + r() * 0.2, 1.2 + r() * 0.6);
    }
  }
}
