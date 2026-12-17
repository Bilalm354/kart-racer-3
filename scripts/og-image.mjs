// Renders public/og.png (1200x630 social preview) from the running game:
// the title screen's attract-mode race with only the logo on top.
// Usage: npm run build && npx vite preview --port 4173 & node scripts/og-image.mjs [track-id] [delay-ms]
import { chromium } from 'playwright';

const track = process.argv[2] ?? 'alpine-pass';
const delay = Number(process.argv[3] ?? 8600);
const out = process.argv[4] ?? 'public/og.png';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.addInitScript((id) => {
  localStorage.setItem('kart-racer:settings', JSON.stringify({ trackId: id, quality: 'high' }));
}, track);
await page.goto('http://localhost:4173/?test');
await page.waitForSelector('#title:not(.hidden)', { timeout: 60_000 });
await page.addStyleTag({
  content: `
    .title-main, .title-side, .title-corner, #beaten, .credit, #hud, #touch { display: none !important; }
    #title { background: none !important; }
    .title-card { position: absolute !important; top: 34px; left: 0; right: 0; gap: 0 !important; }
    .logo { font-size: 104px !important; }
    .tagline { font-size: 30px !important; margin-top: 26px !important; }
  `,
});
await page.waitForTimeout(delay);
await page.screenshot({ path: out });
await browser.close();
console.log('wrote', out);
