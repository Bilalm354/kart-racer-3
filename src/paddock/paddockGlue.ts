import { Color, type Scene } from 'three';
import type { KartModel } from '../render/kartModel';
import { PaddockScenery } from '../render/paddockScenery';
import { load, save } from '../services/storage';
import { forwardSpeed, type KartState } from '../sim/kartPhysics';
import type { Racer, SimEvent } from '../sim/raceSim';
import { inRect, PADDOCK_SPOTS, paddockSurface } from '../track/paddock';
import { NO_BESTS, PaddockGames, type PaddockBests, type PaddockSound } from './games';

export interface PaddockHost {
  scene(): Scene;
  player(): Racer;
  racers(): readonly Racer[];
  models(): readonly KartModel[];
  lowDetail(): boolean;
  callout(text: string, size: 'big' | 'small', ms: number): void;
  toast(text: string, ms: number): void;
  sound(s: PaddockSound): void;
  /** a burst of water at (x, z) */
  splash(x: number, z: number): void;
  confetti(): void;
}

const BESTS_KEY = 'paddock:bests';
const SPLASH = [new Color(0xffffff), new Color(0x8fd8ff), new Color(0x3aa7d8)];
export { SPLASH as SPLASH_COLORS };

/**
 * The game's side of the Paddock: builds the plaza while the Paddock is the
 * world, runs the games (paddock/games.ts) for the player each step, lifts
 * the kart up ramps and into the air for drawing (the sim stays flat), sinks
 * it in the pond, paints the skid-art pad and keeps the HUD line.
 */
export class PaddockGlue {
  scenery: PaddockScenery | null = null;
  games: PaddockGames | null = null;
  /** last painted spot per wheel, to join the dabs into a line */
  private readonly lastPaint = new Map<number, { x: number; z: number }>();
  private hudDrift: string | null = '';
  private hudGame: string | null = '';

  constructor(private readonly host: PaddockHost) {}

  get active(): boolean {
    return this.scenery !== null;
  }

  /** The world changed: build the plaza on the Paddock, take it down elsewhere. */
  setWorld(paddock: boolean) {
    if (paddock === this.active) return;
    if (this.scenery) {
      this.host.scene().remove(this.scenery.group);
      this.scenery.dispose();
      this.scenery = null;
      this.games = null;
      this.showHud(false);
      return;
    }
    this.scenery = new PaddockScenery(this.host.lowDetail());
    this.host.scene().add(this.scenery.group);
    this.games = new PaddockGames(this.loadBests());
    this.scenery.setBests(this.games.bests);
  }

  /** A fresh visit: games idle, bests kept. */
  reset() {
    if (!this.scenery) return;
    this.games = new PaddockGames(this.loadBests());
    this.lastPaint.clear();
    this.showHud(true);
    this.host.toast('Welcome to the Paddock!', 2200);
  }

  /** Leaving the race screen. */
  stop() {
    this.showHud(false);
  }

  /** The sim asks what the ground is (the pond is slow, unless you fly over it). */
  readonly surfaceAt = (x: number, z: number) => paddockSurface(x, z, this.games?.airborne ?? false);

  /** After each practice step on the Paddock. */
  tick(dt: number, events: SimEvent[]) {
    const g = this.games;
    if (!g) return;
    const p = this.host.player();
    const k = p.kart;
    const bumped = events.some((e) => e.kind === 'bump' && e.racer === p.index && !e.withKart && e.impact > 6);
    const out = g.step(dt, {
      x: k.x, z: k.z, yaw: k.yaw, vx: k.vx, vz: k.vz,
      speed: forwardSpeed(k),
      drifting: k.driftDir !== 0,
      driftLevel: k.driftDir !== 0 ? k.driftLevel : 0,
    }, bumped);
    for (const e of out) {
      switch (e.type) {
        case 'callout':
          this.host.callout(e.text, e.size, e.ms);
          break;
        case 'toast':
          this.host.toast(e.text, e.ms);
          break;
        case 'sound':
          this.host.sound(e.sound);
          break;
        case 'splash':
          this.host.splash(e.x, e.z);
          break;
        case 'confetti':
          this.host.confetti();
          break;
        case 'best':
          save(BESTS_KEY, g.bests);
          this.scenery?.setBests(g.bests);
          break;
      }
    }
  }

  /** Before a kart is drawn: up a ramp, in the air, or sunk in the pond. */
  adjustView(r: Racer, v: KartState) {
    const g = this.games;
    if (!g) return;
    if (r === this.host.player()) {
      if (g.airborne) v.grounded = false;
      v.y += g.height;
      if (g.inPond && !g.airborne) v.y -= 0.35;
    } else if (inRect(PADDOCK_SPOTS.pond, v.x, v.z, -0.6)) {
      v.y -= 0.35;
    }
  }

  /** How much of the player's jump height the camera leaves out. */
  cameraDip(): number {
    return this.games ? this.games.height * 0.75 : 0;
  }

  /** Each frame: paint, move pins and cones, the HUD line. */
  render(views: readonly KartState[], time: number) {
    const s = this.scenery;
    const g = this.games;
    if (!s || !g) return;
    const models = this.host.models();
    this.host.racers().forEach((r, i) => {
      const v = views[i];
      const m = models[i];
      if (!v || !m || !m.root.visible) return;
      const angle = v.yaw - m.driftAngle;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const onGround = v.grounded && (r !== this.host.player() || !g.airborne);
      m.rearWheels.forEach((w, n) => {
        const key = i * 2 + n;
        const x = v.x + w.x * cos + w.z * sin;
        const z = v.z - w.x * sin + w.z * cos;
        const last = this.lastPaint.get(key);
        const inside = inRect(PADDOCK_SPOTS.skidArt, x, z, 1);
        if (!onGround || !inside) {
          this.lastPaint.delete(key);
          return;
        }
        const radius = v.driftDir !== 0 ? 0.42 : 0.16;
        const hue = time * 90 + i * 90;
        const d = last ? Math.hypot(x - last.x, z - last.z) : 0;
        // fill the gap since the last frame so fast lines stay joined
        const steps = last && d < 4 ? Math.max(1, Math.ceil(d / 0.15)) : 1;
        for (let t = 1; t <= steps; t++) {
          const f = t / steps;
          s.paint(last && d < 4 ? last.x + (x - last.x) * f : x, last && d < 4 ? last.z + (z - last.z) * f : z, radius, hue);
        }
        this.lastPaint.set(key, { x, z });
      });
    });
    s.update(time, g.pins, g.cones);
    this.setHud(g.driftText, g.gameText);
  }

  private loadBests(): PaddockBests {
    return { ...NO_BESTS, ...load<Partial<PaddockBests>>(BESTS_KEY, {}) };
  }

  private showHud(on: boolean) {
    document.getElementById('paddock-hud')?.classList.toggle('hidden', !on);
    if (!on) this.setHud(null, null);
  }

  private setHud(drift: string | null, game: string | null) {
    if (drift !== this.hudDrift) {
      this.hudDrift = drift;
      const el = document.getElementById('paddock-drift');
      if (el) {
        el.textContent = drift ? `DRIFT ${drift}` : '';
        el.classList.toggle('hidden', !drift);
      }
    }
    if (game !== this.hudGame) {
      this.hudGame = game;
      const el = document.getElementById('paddock-game');
      if (el) {
        el.textContent = game ?? '';
        el.classList.toggle('hidden', !game);
      }
    }
  }
}
