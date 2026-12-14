// Render the app icons and favicon from the real in-game kart model
// (scripts/icon/icon.ts, served by Vite): node scripts/pwa-icons.mjs
// - icon-192.png, icon-512.png, favicon.png: rounded tile, transparent corners
// - icon-maskable-512.png: full bleed, kart inside the 80% safe zone (Android)
// - apple-touch-icon.png: full bleed and opaque (iOS rounds it itself)
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { execFileSync } from 'node:child_process';

const pub = new URL('../public/', import.meta.url).pathname;
const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0];

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader'] });
async function render(file, size, shape = 'round', scale = 1) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  page.on('pageerror', (e) => console.error(e));
  await page.goto(`${base}scripts/icon/?size=${size}&shape=${shape}&scale=${scale}`);
  await page.waitForFunction(() => window.iconReady, null, { timeout: 60000 });
  await page.locator('#tile').screenshot({ path: `${pub}${file}`, omitBackground: shape === 'round' });
  await page.close();
}
await render('icon-192.png', 192);
await render('icon-512.png', 512);
await render('favicon.png', 64);
await render('icon-maskable-512.png', 512, 'square', 0.7);
await render('apple-touch-icon.png', 180, 'square', 0.92);
await browser.close();
await server.close();
// Shrink them ~5x (pngquant, fetched by npx; not a project dependency)
for (const f of ['icon-192', 'icon-512', 'icon-maskable-512', 'apple-touch-icon', 'favicon']) {
  execFileSync('npx', ['-y', 'pngquant-bin@9', '--quality', '80-98', '--speed', '1', '--force', '--output', `${pub}${f}.png`, `${pub}${f}.png`]);
}
console.log('wrote public/icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png, favicon.png');
