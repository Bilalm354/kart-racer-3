import { chromium } from 'playwright';
import { readFileSync } from 'fs';
const o = 'scripts/out/rampage/';
const img = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
const cell = (f, cap, h, note = '') => `<figure><img src="${img(f)}" style="height:${h}px"><figcaption>${cap}${note ? `<em>${note}</em>` : ''}</figcaption></figure>`;
const html = `<html><body style="margin:0;background:#1f2a44;font-family:system-ui,sans-serif;color:#fff;padding:24px;width:1900px">
<style>h2{margin:18px 0 8px;font-size:26px;color:#ffd23f}.row{display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap}figure{margin:0}img{border-radius:18px;display:block}figcaption{font-weight:800;font-size:18px;margin-top:8px;max-width:640px}figcaption em{display:block;font-style:normal;font-weight:600;font-size:15px;opacity:.8}</style>
<h1 style="margin:0 0 4px">Rampage mockups</h1><div style="opacity:.8;font-size:17px">Race screens are on Dune Canyon as a stand-in: the Scrapyard theme (rust, scrap piles, tyre walls) doesn't exist yet.</div>
<h2>1 · Title: where the fifth card goes</h2><div class="row">
${cell(o + 'title-grid-upright.png', 'A (recommended) · Daily on top, 2x2 below', 640, 'Fits every phone, upright and on its side.')}
${cell(o + 'title-grid-side.png', 'A on its side', 300, 'No scrolling.')}
${cell(o + 'title-grid-se.png', 'A on iPhone SE', 640)}
${cell(o + 'title-stack-upright.png', 'B · five stacked cards', 640, 'Fits iPhone 13, but scrolls on iPhone SE and on its side.')}
</div>
<h2>2 · Scrapyard plan (~930 m)</h2><div class="row">
${cell('scripts/out/scrapyard-plan.png', 'Tyre-wall pinch points, wall-lined sweepers, one hairpin', 620, 'Draft layout: closes and fits the rules (radius ≥ 17 m, no straight over 120 m). Boost boxes just before each pinch.')}
${cell(o + 'hud-upright.png', 'HUD mid-chain, upright', 640, 'Time left top left, takedowns + x3 chain where the place sits, purple callout, the wreck tumbling ahead.')}
</div><div class="row">
${cell(o + 'hud-side.png', 'HUD on its side', 420, 'Takedowns top right under pause.')}
</div>
<h2>3 · Board step and results</h2><div class="row">
${cell(o + 'board-upright.png', 'Rampage card → straight to the board', 640, 'Scrapyard map, your best, top 10 by takedowns, Play.')}
${cell(o + 'results-upright.png', 'Results', 640, 'Takedowns, best chain, board neighbours. Share: "I wrecked 23 karts in 90 s at the Scrapyard. Think you can beat it? 🏁"')}
</div></body></html>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1950, height: 1000 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.waitForTimeout(300);
await page.screenshot({ path: 'docs/mockups/rampage.jpg', fullPage: true, quality: 82, type: 'jpeg' });
await browser.close();
