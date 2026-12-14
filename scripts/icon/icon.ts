// The app icon: the real in-game kart (render/kartModel.ts) in 3/4 view on
// the game's navy. Rendered by scripts/pwa-icons.mjs, which opens this page
// through Vite with ?size=N&shape=round|square&scale=S.
import { AmbientLight, DirectionalLight, HemisphereLight, PerspectiveCamera, SRGBColorSpace, Scene, WebGLRenderer } from 'three';
import { KART_COLORS, KartModel } from '../../src/render/kartModel';
import type { KartState } from '../../src/sim/kartPhysics';

const q = new URLSearchParams(location.search);
const size = Number(q.get('size') ?? 512);
const round = q.get('shape') !== 'square';
const scale = Number(q.get('scale') ?? 1); // < 1 shrinks the kart (maskable safe zone)

const tile = document.getElementById('tile')!;
tile.style.width = tile.style.height = `${size}px`;
if (round) tile.style.borderRadius = `${size * 0.22}px`;

// Background: navy with a soft light behind the kart and its shadow on the ground
tile.innerHTML = `<svg viewBox="0 0 64 64" preserveAspectRatio="none"><defs>
  <radialGradient id="g" cx=".5" cy=".42" r=".6"><stop offset="0" stop-color="#3a5590"/><stop offset="1" stop-color="#1f2a44"/></radialGradient></defs>
  <rect width="64" height="64" fill="url(#g)"/>
  <ellipse cx="32" cy="${32 + 16 * scale}" rx="${22 * scale}" ry="${5 * scale}" fill="#000" opacity=".35"/></svg>`;

const canvas = document.createElement('canvas');
const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(2);
renderer.setSize(size, size, false);
renderer.outputColorSpace = SRGBColorSpace;
renderer.setClearColor(0, 0);
canvas.style.transform = `scale(${scale})`;
tile.append(canvas);

const scene = new Scene();
scene.add(new HemisphereLight(0xdff3ff, 0x8a7a6a, 2.0));
const sun = new DirectionalLight(0xfff1d6, 2.8);
sun.position.set(4, 8, 6);
const rim = new DirectionalLight(0xaad4ff, 1.2);
rim.position.set(-6, 3, -4);
scene.add(sun, rim, new AmbientLight(0xffffff, 0.2));

const kart = new KartModel(KART_COLORS[0]!);
const s = {
  x: 0, y: 0, z: 0, yaw: 0.05, vx: 0, vy: 0, vz: 0, steer: -0.5, driftDir: 0, driftCharge: 0, driftLevel: 0,
  boostTime: 0, boostPower: 0, boostStrength: 1, pedal: 1, stallTime: 0, hopTime: 0, grounded: true, driftHeld: false,
} as unknown as KartState;
// Settle the steering and lean as in a race
for (let i = 0; i < 60; i++) kart.update(s, 1 / 60, 0.37 + i / 60);
scene.add(kart.root);

const camera = new PerspectiveCamera(34, 1, 0.1, 100);
camera.position.set(4.4, 2.7, 5.0);
camera.lookAt(0, 0.7, -0.1);
renderer.render(scene, camera);
(window as unknown as { iconReady: boolean }).iconReady = true;
