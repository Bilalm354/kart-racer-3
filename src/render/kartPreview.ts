import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { KART_COLORS, KartModel } from './kartModel';

/**
 * The kart on the setup screen's kart step: a small canvas of its own, slowly turning,
 * so you see the colour you pick. One renderer for the page's life (making and dropping
 * WebGL contexts on every visit runs out of them); it only draws while the step shows.
 */
export class KartPreview {
  private renderer: WebGLRenderer | null = null;
  private failed = false;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(32, 1, 0.1, 50);
  private kart: KartModel | null = null;
  private color = -1;
  private raf = 0;
  private yaw = 2.4;
  private last = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.scene.add(new AmbientLight(0xffffff, 1.4));
    const sun = new DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(3, 6, 4);
    this.scene.add(sun);
    this.camera.position.set(0, 2.3, 5.8);
    this.camera.lookAt(0, 0.45, 0);
  }

  show(color: number) {
    if (this.failed) return;
    if (!this.renderer) {
      // no WebGL to spare: the swatches still work
      if (!this.canvas.getContext('webgl2', { antialias: true, alpha: true })) {
        this.failed = true;
        return;
      }
      try {
        this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
      } catch {
        this.failed = true;
        return;
      }
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    }
    this.setColor(color);
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.draw(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  setColor(color: number) {
    if (color === this.color && this.kart) return;
    this.color = color;
    if (this.kart) {
      this.scene.remove(this.kart.root);
      this.kart.dispose();
    }
    this.kart = new KartModel(KART_COLORS[color] ?? KART_COLORS[0]!);
    this.scene.add(this.kart.root);
  }

  hide() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private draw(now: number) {
    const r = this.renderer;
    if (!r || !this.kart) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== Math.round(w * r.getPixelRatio())) {
      r.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    // a slow turn; held at a three-quarter view when motion is reduced
    if (!document.body.classList.contains('reduce-motion')) this.yaw += dt * 0.6;
    this.kart.root.rotation.y = this.yaw;
    r.render(this.scene, this.camera);
  }
}
