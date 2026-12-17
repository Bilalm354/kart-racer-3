// Records a phone-sized promo clip of the real game: title, Quick race setup, then the autopilot racing.
// Usage: npm run build && npx vite preview --port 4173 & node scripts/promo-video.mjs [track] [race-seconds] [out-dir]
// The page runs on Playwright's fake clock, stepped 1/30 s per frame with a 2x screenshot each, so the clip is smooth
// and sharp however slowly the headless GPU renders (recordVideo and Chrome's screencast only give CSS pixels).
// Writes <out-dir>/frames/*.jpg and <out-dir>/promo.mp4 (needs ffmpeg). scripts/out/ is gitignored.
import { chromium, devices } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const track = process.argv[2] ?? 'alpine-pass';
const raceSeconds = Number(process.argv[3] ?? 24);
const outDir = process.argv[4] ?? 'scripts/out/promo';
const FPS = 30;
const framesDir = join(outDir, 'frames');
rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2 });
await ctx.addInitScript(() => {
  localStorage.setItem('kart-racer:settings', JSON.stringify({ quality: 'high', played: true, difficulty: 'hard' }));
});
// no board server: answer like a deploy without a database
await ctx.route('**/api/**', (r) => r.fulfill({ json: { configured: false } }));
const page = await ctx.newPage();
await page.clock.install({ time: new Date('2026-12-17T12:00:00Z') });
await page.clock.pauseAt(new Date('2026-12-17T12:00:01Z')); // time moves only when we step it
await page.goto('http://localhost:4173/?test&bot');

let n = 0;
/** Advance the game clock by `seconds`, one frame at a time, saving each frame. */
async function film(seconds) {
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    await page.clock.runFor(1000 / FPS);
    await page.screenshot({ path: join(framesDir, `f${String(n++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
  }
}
/** Advance without filming until `selector` shows. */
async function until(selector) {
  for (let i = 0; i < 600 && !(await page.isVisible(selector)); i++) await page.clock.runFor(100);
}

await until('#title:not(.hidden)');
await page.clock.runFor(1500); // let the attract race get going
await film(2.5);
await page.tap('#title [data-action="quick"]');
await film(0.8);
await page.tap(`#setup [data-track="${track}"]`);
await film(0.8);
await page.tap('#setup [data-step="track"] [data-action="next"]');
await film(0.8);
await page.tap('#setup [data-step="difficulty"] [data-action="go"]');
await film(raceSeconds);
await browser.close();
console.log(`${n} frames`);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(framesDir, 'f%05d.jpg'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', join(outDir, 'promo.mp4')]);
console.log('wrote', join(outDir, 'promo.mp4'));
