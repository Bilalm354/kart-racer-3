import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedMesh,
  MeshBasicMaterial, NormalBlending, Object3D, PlaneGeometry, Points, ShaderMaterial,
} from 'three';

interface Particle {
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

/**
 * A pooled point-sprite particle system. Each particle has its own colour,
 * size and lifetime; they fade and shrink as they age.
 */
export class ParticleSystem {
  readonly points: Points;
  private readonly particles: Particle[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private cursor = 0;

  constructor(private readonly capacity: number, additive: boolean) {
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) {
      this.particles.push({ life: 0, maxLife: 1, x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, size: 1, r: 1, g: 1, b: 1 });
    }
    const geo = new BufferGeometry();
    const attr = (a: Float32Array, n: number) => new BufferAttribute(a, n).setUsage(DynamicDrawUsage);
    geo.setAttribute('position', attr(this.positions, 3));
    geo.setAttribute('color', attr(this.colors, 3));
    geo.setAttribute('size', attr(this.sizes, 1));
    geo.setAttribute('alpha', attr(this.alphas, 1));
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      uniforms: { scale: { value: 400 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute float alpha;
        attribute vec3 color;
        uniform float scale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // cap the size so particles right in front of the camera don't fill the screen
          gl_PointSize = min(size * scale / -mv.z, scale * 0.05);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float soft = smoothstep(0.5, 0.15, d);
          gl_FragColor = vec4(vColor, vAlpha * soft);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new Points(geo, mat);
    this.points.frustumCulled = false;
  }

  /** Point size is in pixels at 1 m; keep it in step with the canvas height. */
  setViewportHeight(h: number) {
    (this.points.material as ShaderMaterial).uniforms.scale!.value = h * 0.9;
  }

  emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: Color, size: number, life: number,
  ) {
    const p = this.particles[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.capacity;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.size = size;
    p.life = life;
    p.maxLife = life;
    p.r = color.r; p.g = color.g; p.b = color.b;
  }

  update(dt: number, gravity = 0) {
    for (let i = 0; i < this.capacity; i++) {
      const p = this.particles[i]!;
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
      const t = Math.max(0, p.life / p.maxLife);
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.life > 0 ? p.y : -1000;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 3] = p.r;
      this.colors[i * 3 + 1] = p.g;
      this.colors[i * 3 + 2] = p.b;
      this.sizes[i] = p.size * (0.4 + 0.6 * t);
      this.alphas[i] = t;
    }
    const geo = this.points.geometry;
    for (const name of ['position', 'color', 'size', 'alpha']) geo.getAttribute(name).needsUpdate = true;
  }
}

/** Dark tyre marks left on the road while drifting. A ring buffer of quads. */
export class SkidMarks {
  readonly mesh: InstancedMesh;
  private cursor = 0;
  private readonly dummy = new Object3D();
  private last: ({ x: number; z: number } | null)[] = [];

  constructor(private readonly capacity = 700) {
    const geo = new PlaneGeometry(0.32, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new InstancedMesh(
      geo,
      new MeshBasicMaterial({ color: 0x1b1b1f, transparent: true, opacity: 0.45, depthWrite: false }),
      capacity,
    );
    this.mesh.frustumCulled = false;
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < capacity; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.renderOrder = 1;
  }

  /**
   * Call each frame for each rear wheel (one channel per wheel per kart);
   * pass null to lift the pen.
   */
  add(channel: number, pos: { x: number; z: number } | null) {
    const prev = this.last[channel] ?? null;
    this.last[channel] = pos ? { x: pos.x, z: pos.z } : null;
    if (!pos || !prev) return;
    const dx = pos.x - prev.x;
    const dz = pos.z - prev.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05 || len > 3) return;
    this.dummy.position.set((pos.x + prev.x) / 2, 0.045, (pos.z + prev.z) / 2);
    this.dummy.rotation.set(0, Math.atan2(dx, dz), 0);
    this.dummy.scale.set(1, 1, len + 0.05);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(this.cursor, this.dummy.matrix);
    this.cursor = (this.cursor + 1) % this.capacity;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.capacity; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.last = [];
  }
}

export const DRIFT_COLORS = [
  new Color(0xfff4d6), // level 0: pale smoke
  new Color(0x46b4ff), // blue
  new Color(0xffa02e), // orange
  new Color(0xd36bff), // purple
] as const;

/** Boost exhaust for x2 / x3 item combos. */
export const COMBO_PINK = new Color(0xff4fa3);
export const COMBO_PURPLE = new Color(0xb57bff);
