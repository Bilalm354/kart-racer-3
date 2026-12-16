import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { KART_COLORS, KartModel, type KartLook } from './kartModel';

const BASE_FOV = 32;
const DEG = Math.PI / 180;
/** Below this width/height the camera keeps the kart's width instead of its height. */
const FIT_ASPECT = 1.12;

/**
 * The kart on the setup screen's kart step: a small canvas of its own, slowly turning,
 * so you see the colour you pick. One renderer for the page's life (making and dropping
 * WebGL contexts on every visit runs out of them); it only draws while the step shows.
 */
export class KartPreview {
  private renderer: WebGLRenderer | null = null;
  private failed = false;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(BASE_FOV, 1, 0.1, 50);
  private kart: KartModel | null = null;
  private key = '';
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

  show(color: number, look: KartLook) {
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
    this.setKart(color, look);
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.draw(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  setKart(color: number, look: KartLook) {
    if (this.failed) return;
    const key = `${color}|${look.livery}|${look.number}|${look.plate ?? ''}`;
    if (key === this.key && this.kart) return;
    this.key = key;
    if (this.kart) {
      this.scene.remove(this.kart.root);
      this.kart.dispose();
    }
    this.kart = new KartModel(KART_COLORS[color] ?? KART_COLORS[0]!, false, look);
    this.scene.add(this.kart.root);
  }

  hide() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** Wide canvas: frame by height. Tall canvas (a phone held upright): frame by width so the turning kart never clips. */
  private fit(aspect: number) {
    const tanHalf = Math.tan((BASE_FOV / 2) * DEG);
    const half = aspect >= FIT_ASPECT ? tanHalf : (tanHalf * FIT_ASPECT) / aspect;
    this.camera.aspect = aspect;
    this.camera.fov = (2 * Math.atan(half)) / DEG;
    this.camera.updateProjectionMatrix();
  }

  private draw(now: number) {
    const r = this.renderer;
    if (!r || !this.kart) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const ratio = r.getPixelRatio();
    if (this.canvas.width !== Math.round(w * ratio) || this.canvas.height !== Math.round(h * ratio)) {
      r.setSize(w, h, false);
      this.fit(w / h);
    }
    // a slow turn; held at a three-quarter view when motion is reduced
    if (!document.body.classList.contains('reduce-motion')) this.yaw += dt * 0.6;
    this.kart.root.rotation.y = this.yaw;
    r.render(this.scene, this.camera);
  }
}
