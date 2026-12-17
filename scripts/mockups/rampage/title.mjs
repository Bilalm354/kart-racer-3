import { chromium, devices } from 'playwright';
import { mkdirSync } from 'fs';
const out = 'scripts/out/rampage'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const CARD = `<button class="mode-card" data-action="rampage"><b>Rampage</b><span>Wreck as many karts as you can in 90 s.</span></button>`;
const V = {
  // A: five cards stacked, each a bit tighter
  stack: `.mode-cards{gap:9px}.mode-card{padding:9px 16px}.mode-card b{font-size:1.2rem}.mode-card span{font-size:.85rem}.mode-card.daily-card{min-height:84px}.mode-card .daily-map{width:70px;height:70px}
    @media (max-height:500px) and (orientation:landscape){.mode-cards{gap:6px}.mode-card{padding:5px 14px}.mode-card b{font-size:1rem}.mode-card span{font-size:.78rem}.mode-card.daily-card{min-height:0}.mode-card .daily-map{width:44px;height:44px}.title-main{padding:12px 18px;gap:10px}}`,
  // B: Daily full width, the other four as a 2x2 grid
  grid: `.mode-cards{display:grid;grid-template-columns:1fr 1fr;gap:10px}.mode-card.daily-card{grid-column:1/-1}.mode-card:not(.daily-card){min-height:112px;justify-content:flex-start;padding:12px 14px}.mode-card:not(.daily-card) b{font-size:1.15rem;line-height:1.1}.mode-card:not(.daily-card) span{font-size:.8rem}
    @media (max-height:500px) and (orientation:landscape){.mode-card:not(.daily-card){min-height:0;padding:8px 12px}.mode-cards{gap:8px}}`,
};
const LINES = { quick: 'Race 3 CPU karts on any track.', trial: 'Just you and the clock. Beat the board.', 'live-open': 'Race friends live with a link.', rampage: 'Wreck as many karts as you can in 90 s.' };
for (const [vn, css] of Object.entries(V)) for (const [name, dev] of [['upright', devices['iPhone 13']], ['side', devices['iPhone 13 landscape']], ['se', devices['iPhone SE']]]) {
  const ctx = await browser.newContext({ ...dev });
  await ctx.addInitScript(() => localStorage.setItem('kr3:settings', JSON.stringify({ played: true })));
  const page = await ctx.newPage();
  await page.goto('http://localhost:5199/?test', { waitUntil: 'load' });
  await page.waitForSelector('#title [data-action="quick"]', { timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(({ c, css, vn, LINES }) => {
    document.querySelector('#title [data-action="trial"]').insertAdjacentHTML('afterend', c);
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    if (vn === 'grid') {
      // Online after Time Trial so Rampage sits next to it on the second row? keep order: Quick, Trial / Rampage, Online
      for (const [a, t] of Object.entries(LINES)) { const s = document.querySelector(`#title [data-action="${a}"] span`); if (s) s.textContent = t; }
      const live = document.querySelector('#title [data-action="live-open"] b'); live.textContent = 'Play a friend';
    }
  }, { c: CARD, css, vn, LINES });
  await page.waitForTimeout(400);
  const fit = await page.evaluate(() => { const r = document.querySelector('.title-main').getBoundingClientRect(); const c = document.querySelector('.title-corner').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, cornerBottom: Math.round(c.bottom) }; });
  console.log(vn, name, fit);
  await page.screenshot({ path: `${out}/title-${vn}-${name}.png` });
  await ctx.close();
}
await browser.close();
