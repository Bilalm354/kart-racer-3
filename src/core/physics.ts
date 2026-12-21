import { cos, hypot, sin } from './detMath.js';
import type { WallSegment } from '../track/walls.js';

const KART_RADIUS = 0.85;
const WALL_HALF_THICKNESS = 0.5;
const CELL = 8;
const MAX_SUBSTEP = 0.35;

export interface MoveResult {
  moved: { x: number; y: number; z: number };
  grounded: boolean;
  /** horizontal normal of the wall we hit (pointing away from it), if any */
  wallNormal: { x: number; z: number } | null;
}

/** Same contract a physics engine would fill, so one can be swapped in later. */
export interface CollisionWorld {
  teleport(x: number, y: number, z: number): void;
  move(desired: { x: number; y: number; z: number }): MoveResult;
}

/** One number per grid cell (cells run to a few hundred either way). */
const cellKey = (cx: number, cz: number): number => (cx + 32768) * 65536 + cz + 32768;

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

/**
 * Lightweight collision for a flat track: the kart is a circle and each
 * barrier is a capsule (a thick line segment). Movement is split into small
 * steps so nothing tunnels through a wall, and overlaps are pushed out along
 * the contact normal, which makes the kart slide along barriers.
 *
 * Chosen over a full engine (Rapier was ~1.2 MB gzipped of WebAssembly) to keep
 * the game quick to load on phones. It's deterministic, so it can run on a
 * server too if multiplayer arrives.
 */
export class PhysicsWorld implements CollisionWorld {
  private readonly segs: Seg[];
  private readonly grid: Map<number, number[]>;
  private x = 0;
  private y = 0;
  private z = 0;

  /** `walls`: the barriers, or another kart's world to share them (they never change). */
  constructor(walls: WallSegment[] | PhysicsWorld) {
    if (walls instanceof PhysicsWorld) {
      this.segs = walls.segs;
      this.grid = walls.grid;
      return;
    }
    this.segs = [];
    this.grid = new Map();
    for (const w of walls) {
      const hx = (sin(w.yaw) * w.length) / 2;
      const hz = (cos(w.yaw) * w.length) / 2;
      const seg = { ax: w.x - hx, az: w.z - hz, bx: w.x + hx, bz: w.z + hz };
      const id = this.segs.push(seg) - 1;
      const pad = KART_RADIUS + WALL_HALF_THICKNESS;
      const x0 = Math.floor((Math.min(seg.ax, seg.bx) - pad) / CELL);
      const x1 = Math.floor((Math.max(seg.ax, seg.bx) + pad) / CELL);
      const z0 = Math.floor((Math.min(seg.az, seg.bz) - pad) / CELL);
      const z1 = Math.floor((Math.max(seg.az, seg.bz) + pad) / CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = cellKey(cx, cz);
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(id);
        }
      }
    }
  }

  teleport(x: number, y: number, z: number) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  get position() {
    return { x: this.x, y: this.y, z: this.z };
  }

  move(desired: { x: number; y: number; z: number }): MoveResult {
    const sx = this.x;
    const sy = this.y;
    const sz = this.z;
    const dist = hypot(desired.x, desired.z);
    const steps = Math.max(1, Math.ceil(dist / MAX_SUBSTEP));
    let normal: { x: number; z: number } | null = null;
    for (let i = 0; i < steps; i++) {
      this.x += desired.x / steps;
      this.z += desired.z / steps;
      for (let iter = 0; iter < 3; iter++) {
        const n = this.resolve();
        if (!n) break;
        normal = n;
      }
    }

    this.y += desired.y;
    let grounded = false;
    if (this.y <= 0.001) {
      this.y = 0;
      grounded = true;
    }
    return {
      moved: { x: this.x - sx, y: this.y - sy, z: this.z - sz },
      grounded,
      wallNormal: normal,
    };
  }

  /** Push out of the deepest overlapping wall. Returns its normal, or null. */
  private resolve(): { x: number; z: number } | null {
    const list = this.grid.get(cellKey(Math.floor(this.x / CELL), Math.floor(this.z / CELL)));
    if (!list) return null;
    const minDist = KART_RADIUS + WALL_HALF_THICKNESS;
    let best: { x: number; z: number; depth: number } | null = null;
    for (const id of list) {
      const s = this.segs[id]!;
      const ex = s.bx - s.ax;
      const ez = s.bz - s.az;
      const len2 = ex * ex + ez * ez || 1;
      const t = Math.max(0, Math.min(1, ((this.x - s.ax) * ex + (this.z - s.az) * ez) / len2));
      const px = s.ax + ex * t;
      const pz = s.az + ez * t;
      const dx = this.x - px;
      const dz = this.z - pz;
      const d = hypot(dx, dz);
      if (d < minDist && d > 1e-6) {
        const depth = minDist - d;
        if (!best || depth > best.depth) best = { x: dx / d, z: dz / d, depth };
      }
    }
    if (!best) return null;
    this.x += best.x * (best.depth + 1e-4);
    this.z += best.z * (best.depth + 1e-4);
    return { x: best.x, z: best.z };
  }
}
