// Render SVGs to PNG with the preinstalled Chromium: node scripts/svg-to-png.mjs a.svg [b.svg...]
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const browser = await chromium.launch();
for (const f of process.argv.slice(2)) {
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const svg = readFileSync(f, 'utf8');
  const [, w, h] = svg.match(/width="([\d.]+)" height="([\d.]+)"/).map(Number);
  const k = 900 / Math.max(w, h);
  await page.setViewportSize({ width: Math.round(w * k), height: Math.round(h * k) });
  await page.setContent(`<body style="margin:0">${svg.replace(/width="[\d.]+" height="[\d.]+"/, `width="${w * k}" height="${h * k}"`)}</body>`);
  await page.screenshot({ path: f.replace(/\.svg$/, '.png') });
  await page.close();
}
await browser.close();
