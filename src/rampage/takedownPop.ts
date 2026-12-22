import { BoxGeometry, Mesh, MeshStandardMaterial, type PerspectiveCamera, type Scene, Vector3 } from 'three';
import type { KartColors } from '../render/kartModel';
import type { KartState } from '../sim/kartPhysics';
import { addPop, pendingPoints, popColor, popFrame, type PointsPop } from './rampageView';

export interface TakedownPopHost {
  scene: Scene;
  camera(): PerspectiveCamera;
  reducedMotion(): boolean;
  /** where the "+N" elements go */
  layer: HTMLElement;
  /** the POINTS number they fly into (it bumps as the score goes up) */
  score(): HTMLElement | null;
}

const SCRAP = 64;
const GRAVITY = 22;
const GREY = 0x8a8f96;
const RUST = 0xb5602a;

interface Bit { mesh: Mesh; vx: number; vy: number; vz: number; sx: number; sy: number; sz: number; life: number }

/**
 * A takedown's payoff (render only): the wreck bursts into scrap in its own colours, and a "+N" rises
 * where the hit was, then flies into POINTS, which only counts it as it lands. Pure timing in rampageView.
 */
export class TakedownPop {
  private readonly bits: Bit[] = [];
  private next = 0;
  private readonly pops: { pop: PointsPop; el: HTMLDivElement }[] = [];
  private readonly v = new Vector3();

  constructor(private readonly host: TakedownPopHost) {
    const geo = new BoxGeometry(1.6, 0.4, 1);
    for (let i = 0; i < SCRAP; i++) {
      // the karts' own material, so no new shader compiles mid-race
      const mesh = new Mesh(geo, new MeshStandardMaterial({ color: GREY, flatShading: true, roughness: 0.55, metalness: 0.05 }));
      mesh.visible = false;
      mesh.castShadow = false;
      host.scene.add(mesh);
      this.bits.push({ mesh, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, life: 0 });
    }
  }

  /** A takedown of yours: scrap and a "+points". */
  takedown(k: KartState, colors: KartColors, chain: number, points: number) {
    if (this.host.reducedMotion()) return;
    const palette = [colors.body, colors.accent, colors.body, RUST, GREY];
    const n = 22 + chain * 8;
    for (let i = 0; i < n; i++) {
      const b = this.bits[this.next]!;
      this.next = (this.next + 1) % SCRAP;
      const s = 0.3 + Math.random() * 0.45;
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 7;
      b.mesh.scale.setScalar(s);
      b.mesh.position.set(k.x, 0.7, k.z);
      (b.mesh.material as MeshStandardMaterial).color.setHex(palette[i % palette.length]!);
      b.mesh.visible = true;
      // most of the wreck's speed: the scrap flies on with it, so a hit behind you still reaches the screen
      b.vx = Math.cos(a) * sp + k.vx * 0.85;
      b.vy = 5 + Math.random() * 8;
      b.vz = Math.sin(a) * sp + k.vz * 0.85;
      b.sx = Math.random() * 25;
      b.sy = Math.random() * 25;
      b.sz = Math.random() * 25;
      b.life = 1.8 + Math.random() * 0.6;
    }
    // pinned over the hit on screen, high enough to leave the scrap in view; off screen or behind the camera, just over your kart
    const p = this.v.set(k.x, 4.5, k.z).project(this.host.camera());
    const on = p.z < 1 && Math.abs(p.x) < 0.85 && Math.abs(p.y) < 0.85;
    const w = this.host.layer.clientWidth;
    const h = this.host.layer.clientHeight;
    const pop = addPop(this.pops.map((q) => q.pop), points, chain, on ? (p.x * 0.5 + 0.5) * w : w / 2, on ? (-p.y * 0.5 + 0.5) * h : h * 0.45);
    let entry = this.pops.find((q) => q.pop === pop);
    if (!entry) {
      const el = document.createElement('div');
      el.className = 'points-pop';
      el.setAttribute('aria-hidden', 'true');
      this.host.layer.append(el);
      entry = { pop, el };
      this.pops.push(entry);
    }
    entry.el.textContent = `+${pop.points}`;
    entry.el.style.setProperty('--pop', popColor(pop.chain));
  }

  /** Points still flying to POINTS (the HUD holds them back). */
  pending(): number {
    return pendingPoints(this.pops.map((q) => q.pop));
  }

  update(dt: number) {
    for (const b of this.bits) {
      if (!b.mesh.visible) continue;
      b.life -= dt;
      b.vy -= GRAVITY * dt;
      const m = b.mesh;
      m.position.x += b.vx * dt;
      m.position.y += b.vy * dt;
      m.position.z += b.vz * dt;
      if (m.position.y < 0.15) {
        m.position.y = 0.15;
        b.vy = Math.abs(b.vy) * 0.35;
        b.vx *= 0.7;
        b.vz *= 0.7;
        b.sx *= 0.6;
        b.sy *= 0.6;
        b.sz *= 0.6;
      }
      m.rotation.x += b.sx * dt;
      m.rotation.y += b.sy * dt;
      m.rotation.z += b.sz * dt;
      if (b.life < 0.3) m.scale.multiplyScalar(Math.max(0.01, b.life / (b.life + dt)));
      if (b.life <= 0) m.visible = false;
    }
    const box = this.host.score()?.getBoundingClientRect();
    const layer = this.host.layer.getBoundingClientRect();
    const target = box ? { x: box.left + box.width / 2 - layer.left, y: box.top + box.height / 2 - layer.top } : null;
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const { pop, el } = this.pops[i]!;
      pop.t += dt;
      const f = popFrame(pop, target);
      el.style.transform = `translate(${f.x}px, ${f.y}px) translate(-50%, -50%) scale(${f.scale})`;
      el.style.opacity = f.visible ? '1' : '0';
      if (!f.visible) {
        el.remove();
        this.pops.splice(i, 1);
      }
    }
  }

  /** A new run, or leaving one. */
  clear() {
    for (const b of this.bits) b.mesh.visible = false;
    for (const q of this.pops) q.el.remove();
    this.pops.length = 0;
  }
}
