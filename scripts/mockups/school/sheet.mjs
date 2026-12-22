// Puts title.mjs's screenshots on two sheets: docs/mockups/school-title.jpg and school-drills.jpg.
import { chromium } from 'playwright';
import { readFileSync } from 'fs';
const cell = (f, cap, note, w) => `<figure style="width:${w}px"><img src="data:image/png;base64,${readFileSync(`scripts/out/school/${f}.png`).toString('base64')}"><figcaption>${cap}<em>${note}</em></figcaption></figure>`;
const page = (rows) => `<body style="margin:0;background:#1f2a44;font-family:Nunito,system-ui,sans-serif;color:#fff;padding:28px;width:1200px">
<style>.row{display:flex;gap:24px;margin-bottom:28px;align-items:flex-start}figure{margin:0}img{width:100%;border-radius:18px;display:block}figcaption{font-weight:800;font-size:27px;margin-top:10px;color:#ffd23f}em{display:block;font-style:normal;font-weight:600;font-size:21px;color:#fff}</style>${rows.map((r) => `<div class="row">${r.join('')}</div>`).join('')}`;
const sheets = {
  'school-title': [
    [cell('title-strip-upright', 'A (recommended)', 'Slim row under the rest, with your stars', 384), cell('title-grid-upright', 'B', 'Quick race goes wide, School joins the grid', 384), cell('title-three-upright', 'C', 'Three small cards, names only', 384)],
    [cell('title-strip-side', 'A on its side', 'iPhone 13', 588), cell('title-strip-se-side', 'A on its side', 'Smallest iPhone SE', 588)],
    [cell('title-strip-se', 'A on an iPhone SE', 'Four cards drop their line to fit', 384), cell('title-now-upright', 'Today', 'For comparison', 384)],
  ],
  'school-drills': [
    [cell('drills-upright', 'Pick a drill', 'All nine open from the start', 588), cell('result-upright', 'After a drill', 'Example numbers', 588)],
    [cell('drills-side', 'On its side', 'No scrolling', 800)],
  ],
};
const browser = await chromium.launch();
await Promise.all(Object.entries(sheets).map(async ([n, rows]) => {
  const p = await browser.newPage({ viewport: { width: 1256, height: 900 } });
  await p.setContent(page(rows));
  await p.waitForTimeout(300);
  await p.screenshot({ path: `docs/mockups/${n}.jpg`, fullPage: true, type: 'jpeg', quality: 82 });
}));
await browser.close();
