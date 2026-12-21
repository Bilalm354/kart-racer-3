// Films a phone-sized clip of a Rampage ?bot run on Playwright's fake clock (CSS animations stepped with it), for checking takedown looks.
// Needs `npx vite preview --port 4173`. node scripts/rampage-clip.mjs <name> <startSec> <seconds> <outDir>
// seconds 0: print when the bot's takedowns happen instead (21-27 s holds a single, double and triple). Writes <outDir>/<name>.mp4 (needs ffmpeg).
import { chromium, devices } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const [style, startArg, secArg, outDir] = process.argv.slice(2);
const start = Number(startArg), seconds = Number(secArg);
const FPS = 30;
const framesDir = join(outDir, `frames-${style}`);
rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: seconds ? 2 : 1 });
await ctx.addInitScript(() => {
  localStorage.setItem('kart-racer:settings', JSON.stringify({ quality: 'high', played: true, rampageTip: true }));
});
await ctx.route('**/api/**', (r) => r.fulfill({ json: { configured: false } }));
const page = await ctx.newPage();
await page.clock.install({ time: new Date('2026-12-17T12:00:00Z') });
await page.clock.pauseAt(new Date('2026-12-17T12:00:01Z'));
await page.goto('http://localhost:4173/?test&bot&rampage');
const t = () => page.evaluate(() => { const g = window.__game; const st = g.sim.rampage; return { time: g.sim.time, td: st ? st.takedowns : 0, score: st ? st.score : 0 }; });
for (let i = 0; i < 600; i++) { await page.clock.runFor(100); const s = await t().catch(() => null); if (s && s.time > 0) break; }
if (!seconds) {
  let last = 0;
  for (let i = 0; i < 900; i++) {
    await page.clock.runFor(100);
    const s = await t();
    if (s.td !== last) { console.log(s.time.toFixed(1), s.td, s.score); last = s.td; }
    if (s.time > 60) break;
  }
} else {
  while ((await t()).time < start) await page.clock.runFor(100);
  let n = 0;
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    await page.clock.runFor(1000 / FPS);
    await page.evaluate(() => { const now = Date.now(); window.__anims ??= new WeakMap(); for (const a of document.getAnimations()) { if (!window.__anims.has(a)) window.__anims.set(a, now); a.pause(); a.currentTime = now - window.__anims.get(a); } });
    await page.screenshot({ path: join(framesDir, `f${String(n++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 90 });
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(framesDir, 'f%05d.jpg'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'medium', '-movflags', '+faststart', join(outDir, `${style}.mp4`)]);
  console.log('wrote', join(outDir, `${style}.mp4`), n);
}
await browser.close();
