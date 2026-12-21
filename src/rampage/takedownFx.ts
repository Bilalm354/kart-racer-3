import {
  AdditiveBlending, BoxGeometry, Color, CylinderGeometry, DoubleSide, IcosahedronGeometry, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, PerspectiveCamera, PointLight, RingGeometry, type Scene, type WebGLRenderer, Vector3,
} from 'three';
import type { ChaseCamera } from '../render/chaseCamera';
import type { KartModel } from '../render/kartModel';
import type { RaceSim, Racer, SimEvent } from '../sim/raceSim';

/**
 * PROTOTYPE: four takedown looks to choose from, picked with ?tdfx=boom | punch | pip | pop.
 * Render only: nothing here feeds the sim.
 */
export type FxStyle = 'boom' | 'punch' | 'pip' | 'pop';
const STYLES: readonly string[] = ['boom', 'punch', 'pip', 'pop'];

export function fxStyleFromUrl(): FxStyle | null {
  if (typeof location === 'undefined') return null;
  const s = new URLSearchParams(location.search).get('tdfx');
  return s && STYLES.includes(s) ? (s as FxStyle) : null;
}

export interface FxHost {
  scene: Scene;
  renderer: WebGLRenderer;
  chase: ChaseCamera;
  sim(): RaceSim;
  player(): Racer;
  models(): readonly KartModel[];
  spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: Color, size: number, life: number): void;
  smoke(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: Color, size: number, life: number): void;
}

const CHAIN_COLORS = ['#b57bff', '#b57bff', '#ff5fa8', '#9b5bff'];

interface Bit { mesh: Mesh; vx: number; vy: number; vz: number; spin: Vector3; life: number }
interface Boom { core: Mesh; mid: Mesh; outer: Mesh; ring: Mesh; t: number; size: number }

export class TakedownFx {
  private readonly bits: Bit[] = [];
  private readonly booms: Boom[] = [];
  private readonly light = new PointLight(0xff8a2a, 0, 40, 1.5);
  private lightT = 9;
  private readonly fires = new Map<number, number>();
  private readonly overlay: HTMLDivElement;
  private readonly pipFrame: HTMLDivElement;
  private readonly pipCam = new PerspectiveCamera(45, 16 / 10, 0.3, 600);
  private pip: { racer: number; t: number; side: number } | null = null;
  private punchT = 9;
  private readonly pops: { el: HTMLDivElement; sx: number; sy: number; points: number; t: number }[] = [];
  private clock = 0;

  constructor(readonly style: FxStyle, private readonly host: FxHost) {
    host.scene.add(this.light);
    this.overlay = document.createElement('div');
    this.overlay.className = 'tdfx-overlay';
    this.pipFrame = document.createElement('div');
    this.pipFrame.className = 'tdfx-pip hidden';
    this.pipFrame.innerHTML = '<span>TAKEDOWN CAM</span>';
    const app = document.querySelector('#app') ?? document.body;
    app.append(this.overlay, this.pipFrame);
  }

  onEvent(e: SimEvent) {
    if (e.kind !== 'takedown' || e.by !== this.host.player().index) return;
    const victim = this.host.sim().racers[e.racer];
    const model = this.host.models()[e.racer];
    if (!victim || !model) return;
    const k = victim.kart;
    switch (this.style) {
      case 'boom': this.boom(k.x, k.z, e.chain, model); this.fires.set(e.racer, this.clock + 2.4); break;
      case 'punch': this.punch(e.chain); break;
      case 'pip': this.pip = { racer: e.racer, t: 0, side: e.racer % 2 ? 1 : -1 }; break;
      case 'pop': this.scrap(k.x, k.z, k.vx, k.vz, model, e.chain); this.popScore(k.x, k.z, e.chain); break;
    }
  }

  // ------------------------------------------------------------ boom: fireball, shockwave, wheels off
  private boom(x: number, z: number, chain: number, model: KartModel) {
    const add = (color: number, opacity: number) => {
      const m = new Mesh(new IcosahedronGeometry(1, 2), new MeshBasicMaterial({ color, transparent: true, opacity, blending: AdditiveBlending, depthWrite: false }));
      m.position.set(x, 1, z);
      this.host.scene.add(m);
      return m;
    };
    const ring = new Mesh(new RingGeometry(0.8, 1, 48), new MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.9, side: DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.15, z);
    this.host.scene.add(ring);
    this.booms.push({ core: add(0xfff3b0, 1), mid: add(0xff9a2a, 0.85), outer: add(0xc2361a, 0.6), ring, t: 0, size: 0.55 + (chain - 1) * 0.2 });
    this.light.position.set(x, 3, z);
    this.lightT = 0;
    // the wheels come off
    const tyre = new MeshLambertMaterial({ color: 0x222222 });
    for (let i = 0; i < 4; i++) {
      const w = new Mesh(new CylinderGeometry(0.32, 0.32, 0.26, 12), tyre);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.5, z);
      this.host.scene.add(w);
      const a = Math.random() * Math.PI * 2;
      const sp = 6 + Math.random() * 6;
      this.bits.push({ mesh: w, vx: Math.cos(a) * sp, vy: 8 + Math.random() * 6, vz: Math.sin(a) * sp, spin: new Vector3(Math.random() * 20, Math.random() * 20, 0), life: 2.2 });
    }
    for (let i = 0; i < 40 + chain * 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 6 + Math.random() * 10;
      this.host.spark(x, 1, z, Math.cos(a) * sp, 4 + Math.random() * 10, Math.sin(a) * sp, new Color(i % 2 ? 0xffb02a : 0xffee88), 0.35, 0.6 + Math.random() * 0.4);
    }
    void model;
    this.host.chase.addShake(0.5 + chain * 0.2);
  }

  // ------------------------------------------------------------ punch: flash, zoom kick, speed lines
  private punch(chain: number) {
    this.punchT = 0;
    this.overlay.style.setProperty('--fx', CHAIN_COLORS[chain] ?? '#b57bff');
    this.overlay.className = 'tdfx-overlay';
    void this.overlay.offsetWidth;
    this.overlay.className = 'tdfx-overlay punch';
    const callout = document.querySelector('#td-callout');
    if (callout) {
      callout.classList.remove('slam');
      void (callout as HTMLElement).offsetWidth;
      callout.classList.add('slam');
    }
    this.host.chase.addShake(0.6 + chain * 0.2);
  }

  // ------------------------------------------------------------ pop: scrap burst and +N flying to the score
  private scrap(x: number, z: number, vx: number, vz: number, model: KartModel, chain: number) {
    const mats = [model.colors.body, model.colors.accent, 0x8a8f96, 0xb5602a, 0x8a8f96].map((c) => new MeshLambertMaterial({ color: c }));
    for (let i = 0; i < 22 + chain * 8; i++) {
      const s = 0.15 + Math.random() * 0.35;
      const b = new Mesh(new BoxGeometry(s * 1.6, s * 0.4, s), mats[i % mats.length]!);
      b.position.set(x, 0.7, z);
      this.host.scene.add(b);
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 7;
      this.bits.push({ mesh: b, vx: Math.cos(a) * sp + vx * 0.4, vy: 5 + Math.random() * 8, vz: Math.sin(a) * sp + vz * 0.4, spin: new Vector3(Math.random() * 25, Math.random() * 25, Math.random() * 25), life: 1.6 + Math.random() * 0.6 });
    }
  }

  /**
   * +N where the hit happened on screen, pinned there (not re-projected each frame, which made it jump
   * and look doubled), then into POINTS. A takedown while one is still rising adds to it: one number.
   */
  private popScore(x: number, z: number, chain: number) {
    const open = this.pops.find((q) => q.t < 0.45);
    if (open) {
      open.points += chain;
      open.t = Math.min(open.t, 0.1);
      this.paintPop(open.el, open.points, chain);
      return;
    }
    const v = new Vector3(x, 1.5, z).project(this.host.chase.camera);
    // behind the camera or off screen: start just above the kart instead
    const onScreen = v.z < 1 && Math.abs(v.x) < 0.85 && Math.abs(v.y) < 0.85;
    const sx = onScreen ? (v.x * 0.5 + 0.5) * innerWidth : innerWidth / 2;
    const sy = onScreen ? (-v.y * 0.5 + 0.5) * innerHeight : innerHeight * 0.55;
    const el = document.createElement('div');
    el.className = 'tdfx-pop';
    el.style.opacity = '0';
    this.paintPop(el, chain, chain);
    (document.querySelector('#app') ?? document.body).append(el);
    this.pops.push({ el, sx, sy, points: chain, t: 0 });
  }

  /** points still flying to POINTS: the HUD holds them back until they land */
  pendingPoints(): number {
    return this.pops.reduce((n, q) => n + (q.t < 0.85 ? q.points : 0), 0);
  }

  private paintPop(el: HTMLDivElement, points: number, chain: number) {
    el.textContent = `+${points}`;
    el.style.setProperty('--fx', chain >= 3 ? '#b57bff' : chain === 2 ? '#ff5fa8' : '#ffd23f');
  }

  update(dt: number, time: number) {
    this.clock = time;
    if (this.pip) this.pip.t += dt;
    const g = 22;
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i]!;
      b.life -= dt;
      b.vy -= g * dt;
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.y += b.vy * dt;
      b.mesh.position.z += b.vz * dt;
      if (b.mesh.position.y < 0.15) {
        b.mesh.position.y = 0.15;
        b.vy = Math.abs(b.vy) * 0.35;
        b.vx *= 0.7;
        b.vz *= 0.7;
        b.spin.multiplyScalar(0.6);
      }
      b.mesh.rotation.x += b.spin.x * dt;
      b.mesh.rotation.y += b.spin.y * dt;
      b.mesh.rotation.z += b.spin.z * dt;
      if (b.life < 0.3) b.mesh.scale.setScalar(Math.max(0.01, b.life / 0.3));
      if (b.life <= 0) {
        this.host.scene.remove(b.mesh);
        b.mesh.geometry.dispose();
        this.bits.splice(i, 1);
      }
    }
    for (let i = this.booms.length - 1; i >= 0; i--) {
      const b = this.booms[i]!;
      b.t += dt;
      const u = b.t;
      const grow = (end: number, dur: number) => end * b.size * (1 - Math.pow(1 - Math.min(1, u / dur), 3));
      b.core.scale.setScalar(Math.max(0.01, grow(2.4, 0.18) * (1 - Math.min(1, u / 0.5))));
      b.mid.scale.setScalar(Math.max(0.01, grow(3.6, 0.3)));
      b.outer.scale.setScalar(Math.max(0.01, grow(5, 0.45)));
      b.mid.position.y = 1 + u * 3;
      b.outer.position.y = 1 + u * 4;
      (b.mid.material as MeshBasicMaterial).opacity = Math.max(0, 0.9 - u * 1.3);
      (b.outer.material as MeshBasicMaterial).opacity = Math.max(0, 0.6 - u * 0.8);
      b.ring.scale.setScalar(1 + grow(16, 0.5));
      (b.ring.material as MeshBasicMaterial).opacity = Math.max(0, 0.9 - u * 1.8);
      if (u > 0.3 && u - dt <= 0.3) {
        for (let j = 0; j < 14; j++) this.host.smoke(b.core.position.x + (Math.random() - 0.5) * 3, 1.5, b.core.position.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3, new Color(0x2a2624), 2.2 + Math.random(), 1.4);
      }
      if (u > 0.8) {
        for (const m of [b.core, b.mid, b.outer, b.ring]) { this.host.scene.remove(m); m.geometry.dispose(); }
        this.booms.splice(i, 1);
      }
    }
    this.lightT += dt;
    this.light.intensity = this.lightT < 0.5 ? 600 * (1 - this.lightT / 0.5) : 0;
    // the wreck burns while it flies
    const models = this.host.models();
    for (const [i, until] of this.fires) {
      const m = models[i];
      if (!m || time > until) { this.fires.delete(i); continue; }
      if (Math.random() < dt * 60) {
        const p = m.root.position;
        this.host.spark(p.x + (Math.random() - 0.5), p.y + 0.6, p.z + (Math.random() - 0.5), (Math.random() - 0.5), 3 + Math.random() * 2, (Math.random() - 0.5), new Color(Math.random() < 0.5 ? 0xff7a1a : 0xffc23a), 0.5, 0.35);
      }
    }
    // punch: a quick zoom in and spring back
    this.punchT += dt;
    const p = this.punchT;
    this.host.chase.fovPunch = p < 0.08 ? -16 * (p / 0.08) : p < 0.6 ? -16 * Math.exp(-(p - 0.08) * 9) * Math.cos((p - 0.08) * 14) : 0;
    // pop: +N rises from where the hit was, then flies to the score (which flares as it lands)
    const target = document.querySelector('#hud-score')?.getBoundingClientRect();
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const q = this.pops[i]!;
      const before = q.t;
      q.t += dt;
      let sx = q.sx;
      let sy = q.sy - Math.min(q.t, 0.45) * 90;
      const fly = Math.min(1, Math.max(0, (q.t - 0.45) / 0.4));
      if (target && fly > 0) {
        const e = fly * fly;
        sx += (target.left + target.width / 2 - sx) * e;
        sy += (target.top + target.height / 2 - sy) * e;
      }
      const scale = q.t < 0.15 ? 0.4 + (q.t / 0.15) * 1.4 : 1.8 - fly * 1.2;
      q.el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(${scale})`;
      q.el.style.opacity = fly >= 1 ? '0' : '1';
      if (before < 0.85 && q.t >= 0.85) {
        const hud = document.querySelector('#hud-takedowns');
        hud?.classList.remove('tdfx-flare');
        void (hud as HTMLElement | null)?.offsetWidth;
        hud?.classList.add('tdfx-flare');
      }
      if (q.t > 0.9) { q.el.remove(); this.pops.splice(i, 1); }
    }
  }

  /** After the main render: the takedown cam window. */
  afterRender() {
    if (!this.pip) return;
    const pip = this.pip;
    const m = this.host.models()[pip.racer];
    if (!m || pip.t > 1.8) {
      this.pip = null;
      this.pipFrame.classList.add('hidden');
      return;
    }
    this.pipFrame.classList.remove('hidden');
    const r = this.pipFrame.getBoundingClientRect();
    const p = m.root.position;
    const a = pip.side * (0.9 + pip.t * 0.6);
    this.pipCam.position.set(p.x + Math.cos(a) * 9, Math.max(1.5, p.y * 0.6 + 2.5), p.z + Math.sin(a) * 9);
    this.pipCam.lookAt(p.x, p.y + 0.5, p.z);
    this.pipCam.aspect = r.width / r.height;
    this.pipCam.updateProjectionMatrix();
    const ren = this.host.renderer;
    const h = ren.domElement.clientHeight;
    ren.setScissorTest(true);
    ren.setScissor(r.left, h - r.bottom, r.width, r.height);
    ren.setViewport(r.left, h - r.bottom, r.width, r.height);
    ren.render(this.host.scene, this.pipCam);
    ren.setScissorTest(false);
    ren.setViewport(0, 0, ren.domElement.clientWidth, h);
  }
}
