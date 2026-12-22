// Driving school mockups (docs/rivals-school-plan.md, B): injected into the real title, setup and results screens.
// Needs: npm run build && npx vite preview --port 4173 --strictPort. Then sheet.mjs makes docs/mockups/school.jpg.
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'fs';
const out = 'scripts/out/school';
mkdirSync(out, { recursive: true });
const star = (on, s = 18) => `<svg class="star" width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z" fill="${on ? '#ffd23f' : '#e3e6ee'}" stroke="#1f2a44" stroke-width="2" stroke-linejoin="round"/></svg>`;
const count = `<i class="stars">${star(1, 20)}7/27</i>`;
const card = (cls, line, extra = '') => `<button class="mode-card school-card ${cls}" data-action="school"><b>Driving school</b><span>${line}</span>${extra}</button>`;
const base = `.mode-card .stars{position:absolute;right:16px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:5px;font-style:normal;font-weight:900;font-size:1.05rem}
  @media (orientation:portrait) and (max-height:760px){#title{padding-top:calc(66px + var(--safe-top))}.title-card{gap:12px}.title-main{padding:14px 16px;gap:10px}
    .mode-cards{gap:10px}.mode-card.daily-card{min-height:84px}.mode-card .daily-map{width:70px;height:70px}
    .mode-card:not(.daily-card){padding:9px 14px}.mode-card:not(.daily-card) b{font-size:1.15rem}.mode-card:not(.daily-card) span{font-size:.8rem}}
  @media (orientation:portrait) and (max-width:380px){.title-main{padding:12px 10px}.mode-cards{width:min(340px,calc(100vw - 48px))}.logo{font-size:42px;white-space:nowrap}}
  @media (orientation:portrait) and (max-height:620px){.mode-card:not(.daily-card):not(.wide)>span{display:none}}
  .mode-card.wide{grid-column:1/-1}.mode-card.wide.school-card{padding-right:96px}`;
const V = {
  // A: a full-width strip under the 2x2
  strip: { css: base, at: ['trial', card('wide', 'Learn to drift and boost.', count)] },
  // B: Quick race goes full width too, School takes the free spot in the 2x2
  grid: { css: base, wide: 'quick', at: ['trial', card('', 'Learn to drift and boost.')] },
  // C: Quick race + Rampage, then three small name-only cards
  three: {
    css: `${base}.mode-cards{grid-template-columns:repeat(6,1fr)}[data-action=quick],[data-action=rampage]{grid-column:span 3}
      .mode-card.sm{grid-column:span 2;padding:12px 6px!important;align-items:center;justify-content:center;text-align:center}.mode-card.sm b{font-size:1rem!important;line-height:1.1}.mode-card.sm span{display:none}`,
    small: ['live-open', 'trial'], at: ['trial', card('sm', '')],
  },
};
const devs = { upright: devices['iPhone 13'], se: { ...devices['iPhone 13'], viewport: { width: 375, height: 553 }, deviceScaleFactor: 2 }, tiny: devices['iPhone SE'], side: devices['iPhone 13 landscape'], 'se-side': devices['iPhone SE landscape'] };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const open = async (dev) => {
  const ctx = await browser.newContext({ ...dev });
  await ctx.addInitScript(() => localStorage.setItem('kart-racer:settings', JSON.stringify({ played: true })));
  const page = await ctx.newPage();
  await page.goto('http://localhost:4173/?test');
  await page.waitForSelector('#title:not(.hidden)', { timeout: 60000 });
  await page.waitForTimeout(700);
  return page;
};
const only = process.argv[2]; // one device per process: run them side by side
for (const [dn, dev] of Object.entries(devs).filter(([n]) => n === only)) for (const [vn, v] of Object.entries({ now: null, ...V })) {
  const page = await open(dev);
  const off = await page.evaluate((v) => {
    const q = (a) => document.querySelector(`#title .mode-card[data-action="${a}"]`);
    if (v) {
      const st = document.createElement('style');
      st.textContent = v.css;
      document.head.append(st);
      if (v.wide) q(v.wide).classList.add('wide');
      (v.small ?? []).forEach((a) => q(a).classList.add('sm'));
      q(v.at[0]).insertAdjacentHTML('afterend', v.at[1]);
    }
    // the same check as e2e's titleFits
    return ['.logo', '.tagline', '.title-main', '.mode-card', '.title-links .link-btn:not(.hidden)', '.title-corner .icon-btn', '.credit']
      .flatMap((s) => [...document.querySelectorAll(`#title ${s}`)].filter((e) => e.offsetParent).map((e) => {
        const r = e.getBoundingClientRect();
        const o = Math.max(-r.top, -r.left, r.bottom - innerHeight, r.right - innerWidth);
        return o > 1 ? `${s} ${Math.round(o)}px` : null;
      })).filter(Boolean).concat(`panel ${Math.round(document.querySelector('.title-main').getBoundingClientRect().height)} of ${innerHeight}`,
        `logo top ${Math.round(document.querySelector('#title .logo').getBoundingClientRect().top)}, corner bottom ${Math.round(document.querySelector('.title-corner .gear').getBoundingClientRect().bottom)}`);
  }, v);
  console.log(dn, vn, off.join(', '));
  await page.screenshot({ path: `${out}/title-${vn}-${dn}.png` });
  await page.context().close();
}

// the drill list, in setup's panel, and a drill's result
const DRILLS = [['First drift', 3], ['Hairpin', 2], ['Big charge', 1], ['Flick', 1], ['S\u2011bends', 0], ['Rocket start', 0], ['X2, then X3', 0], ['Box run', 0], ['Final', 0]];
const drills = DRILLS.map(([n, s], i) => `<button class="drill${i === 4 ? ' on' : ''}"><b>${n}</b><span>${[0, 1, 2].map((k) => star(k < s)).join('')}</span></button>`).join('');
const css = `#setup h2{padding:0!important}#setup #setup-note{display:none}.drills{display:grid;grid-template-columns:repeat(3,1fr);gap:12px 10px;margin-top:6px}
  .drill{position:relative;border:0;border-radius:16px;background:#fff;color:var(--ink);font:inherit;padding:10px 4px 8px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:6px;min-height:84px;box-shadow:0 4px 0 #c9cfdb}
  .drill small{font-weight:900;color:var(--ink-2)}.drill b{font-weight:900;font-style:italic;font-size:1rem;line-height:1.1}.drill span{display:flex;gap:1px}
  .drill.on{background:var(--sun);box-shadow:0 0 0 3px var(--ink),0 5px 0 #d69e00}
  .goal{margin:14px 0 0;font-weight:700}.goal b{display:block;font-weight:900;font-style:italic;font-size:1.25rem}
  .limits{display:flex;justify-content:center;gap:14px;margin-top:10px;font-weight:800}.limits span{display:flex;align-items:center;gap:3px}
  @media (max-height:500px) and (orientation:landscape){.drills{grid-template-columns:repeat(5,1fr);gap:9px;margin-top:4px}.drill{min-height:0;padding:5px 4px;gap:2px}.drill small{display:none}.drill b{font-size:.9rem}.goal{margin-top:8px}.goal b{display:inline;font-size:1rem}.limits{margin-top:4px}}
  @media (max-height:620px) and (orientation:portrait){.drills{gap:9px;margin-top:0}.drill{min-height:66px;padding:6px 4px}.drill b{font-size:.92rem}.goal{margin-top:10px;font-size:.95rem}.goal b{font-size:1.05rem}#setup .panel h2{font-size:1.5rem;margin-bottom:4px}}
  .big-stars{display:flex;justify-content:center;gap:8px;margin:10px 0}`;
for (const [dn, dev] of [['upright', devs.upright], ['se', devs.se], ['side', devs.side]].filter(([n]) => n === only)) {
  const page = await open(dev);
  await page.tap('#title [data-action="rampage"]');
  await page.waitForTimeout(500);
  const r = await page.evaluate(({ drills, css }) => {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.append(st);
    document.querySelector('#setup-title').textContent = 'Driving school';
    document.querySelector('#setup-note').textContent = '';
    document.querySelector('#setup .setup-garage')?.classList.add('hidden');
    document.querySelector('#setup .rampage-board').outerHTML = `<div class="drills">${drills}</div><p class="goal"><b>S-bends</b> Link four drifts without a gap.</p>`;
    const p = document.querySelector('#setup .panel');
    return p.scrollHeight - p.clientHeight;
  }, { drills, css });
  console.log('drills', dn, 'scroll', r);
  await page.screenshot({ path: `${out}/drills-${dn}.png` });
  if (dn === 'upright') {
    await page.evaluate(({ stars, s3 }) => {
      document.querySelector('#setup').classList.add('hidden');
      const res = document.querySelector('#results');
      res.classList.remove('hidden');
      res.querySelector('.panel').innerHTML = `<h2>Two stars!</h2><p class="results-sub">Drill 5 · S-bends</p><div class="big-stars">${stars}</div>
        <div class="result-total">0:12.480</div><div class="badge">New best!</div><p class="medal"><b>0.63 s to three stars</b>${s3}</p>
        <div class="menu results-actions"><button class="btn primary">Try again</button><button class="btn">Next drill</button><button class="btn">All drills</button></div>`;
    }, { stars: star(1, 64) + star(1, 64) + star(0, 64), s3: '' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/result-upright.png` });
  }
  await page.context().close();
}
await browser.close();
