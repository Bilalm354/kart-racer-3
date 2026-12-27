// Mockups of the Grand Prix cups (docs/cups-plan.md), drawn over the real game. Needs `npx vite --port 5199`.
// node scripts/mockups/cups.mjs <out dir>
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, devices } from 'playwright';
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const cups = JSON.parse(readFileSync('docs/cup-tracks.json'));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const CSS = `
.cups{display:flex;flex-direction:column;gap:9px;width:100%;max-width:420px;margin:8px auto 0}
.cup{position:relative;display:grid;grid-template-columns:1fr auto;gap:2px 10px;align-items:center;padding:6px 12px;border:3px solid rgba(255,255,255,.45);border-radius:16px;background:color-mix(in srgb,var(--c) 38%,#1f2a44);color:#fff;font:inherit;text-align:left}
.cup b{font-weight:900;font-size:1.15rem;text-shadow:0 2px 0 var(--ink)}
.cup .maps{grid-column:1/-1;display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.cup .maps svg{width:100%;height:44px;display:block}
.cup .tr{display:flex;gap:5px}
.cup.sel{border-color:var(--sun);box-shadow:0 0 0 3px var(--sun),0 6px 14px rgba(0,0,0,.25)}
.cup.sel::after{content:'✓';position:absolute;top:-10px;right:-10px;width:26px;height:26px;border-radius:50%;background:var(--sun);color:var(--ink);font-weight:900;line-height:26px;text-align:center}
.tro{width:22px;height:22px;display:block}
.setup-diff .mode-card{position:relative}.setup-diff .tro{position:absolute;right:16px;top:50%;width:30px;height:30px;transform:translateY(-50%)}
.setup-diff .tro{box-sizing:content-box;padding:5px;border-radius:50%;background:#fff}.won{display:flex;flex-direction:column;align-items:center;margin:2px 0 6px}.won .tro{width:84px;height:84px}.won b{font-weight:900;font-size:1.1rem}`;
async function open() {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2 });
  await ctx.addInitScript(() => localStorage.setItem('kr3:settings', JSON.stringify({ played: true, driftTip: true, rampageTip: true, muted: true, brakeOnce: true, mapOnce: true, trackMap: true, name: '' })));
  const page = await ctx.newPage();
  await page.route('**/api/**', (r) => r.fulfill({ json: { configured: false } }));
  page.on('pageerror', (e) => console.log('ERROR', e.message));
  await page.goto('http://localhost:5199/?test&bot');
  await page.waitForFunction(() => window.__game && !document.querySelector('#title').classList.contains('hidden'), null, { timeout: 90000 });
  await page.addStyleTag({ content: CSS });
  await page.evaluate(async (cups) => {
    const [{ TRACKS }, { miniMap }, daily] = await Promise.all([import('/src/track/tracks.ts'), import('/src/ui/ui.ts'), import('/src/track/daily.ts')]);
    const col = { bronze: '#d98a4b', silver: '#c3ccd9', gold: '#ffd23f' };
    window.tro = (m) => `<svg class="tro" viewBox="0 0 24 24"><g ${m ? `fill="${col[m]}" stroke="#1f2a44"` : 'fill="none" stroke="currentColor" opacity=".4"'} stroke-width="1.6" stroke-linejoin="round"><path d="M7 5H3.5c0 4 1.500 6 4.500 6.500M17 5h3.500c0 4-1.500 6-4.500 6.500" fill="none"/><path d="M7 3h10v6.500a5 5 0 0 1-10 0zM10.700 14.300h2.600V18h-2.600zM7.500 18h9v3h-9z"/></g></svg>`;
    const defs = cups.map((c) => ({ name: c.name, defs: c.tracks.map((t) => {
      const base = daily.generateDaily(t.seed).def;
      return { ...base, id: t.name, name: t.name, laps: 3 };
    }) }));
    window.cups = [{ name: 'Classic Cup', defs: TRACKS }, ...defs];
    window.miniMap = miniMap;
  }, cups);
  return page;
}
async function menus() {
  const page = await open();
  await page.tap('#title [data-action="quick"]');
  await page.evaluate(() => { document.querySelector('#setup-all-note').textContent = '4 cups to win'; });
  await page.tap('#setup [data-choice="all"]');
  await page.waitForTimeout(500);
  await page.evaluate(() => { document.querySelector('#setup .panel').scrollTop = 0; });
  await page.screenshot({ path: `${out}/1.png` });
  await page.evaluate(() => {
    const c = document.querySelector('#setup .setup-course');
    window.old = c.innerHTML;
    const got = [['gold', 'gold', 'silver', 0], ['gold', 'bronze', 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    const cs = ['#7ac74f', '#f0d9a0', '#e8603c', '#9fd3f5'];
    c.innerHTML = `<div class="cups">${window.cups.map((k, i) => `<button class="cup${i === 1 ? ' sel' : ''}" style="--c:${cs[i]}"><b>${k.name}</b><span class="tr">${got[i].map(window.tro).join('')}</span><span class="maps">${k.defs.map((d) => window.miniMap(d, true)).join('')}</span></button>`).join('')}</div>`;
    document.querySelector('#setup-title').textContent = 'Grand Prix';
    document.querySelector('#setup .panel').scrollTop = 0;
  });
  await page.waitForTimeout(300);
  console.log('cup step scrolls by', await page.evaluate(() => { const p = document.querySelector('#setup .panel'); return p.scrollHeight - p.clientHeight; }));
  await page.screenshot({ path: `${out}/2.png` });
  await page.evaluate(() => { document.querySelector('#setup .setup-course').innerHTML = window.old; });
  await page.tap('#setup [data-step="track"] [data-action="next"]');
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    document.querySelector('#setup-title').textContent = 'Coast Cup';
    ['gold', 'bronze', 0, 0].forEach((m, i) => document.querySelectorAll('.setup-diff .mode-card')[i].insertAdjacentHTML('beforeend', window.tro(m)));
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/3.png` });
}
async function race() {
  const page = await open();
  await page.evaluate(() => { const g = window.__game; const def = window.cups[1].defs[3]; g.currentTrackDef = () => def; g.loadTrack(def); g.startRace('race'); });
  await page.waitForFunction(() => window.__game.race.phase === 'racing' && window.__game.race.raceTime > 7, null, { timeout: 150000 });
  await page.screenshot({ path: `${out}/4.png` });
  // the real results screen, with a cup's points in it
  await page.waitForFunction(() => { const g = window.__game; for (let i = 0; i < 40 && g.race.phase !== 'finished'; i++) g.tick(1 / 60); return g.race.phase === 'finished'; }, null, { timeout: 100000, polling: 50 }).catch((e) => console.log(e.message));
  await page.waitForSelector('#results:not(.hidden)', { timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    const g = window.__game;
    const n = ['You', 'Rosa', 'Bolt', 'Pip', 'Juno', 'Moss', 'Fizz', 'Tank'];
    const p = [54, 47, 41, 30, 26, 18, 10, 2];
    g.ui.showGrandPrix({ title: 'Final points', rows: n.map((name, i) => ({ name, color: i, points: p[i], gained: 0, you: !i })) });
    // rivals still coming home would redraw the real results over this
    g.showRaceResults = () => {};
    g.ui.showRaceResults = () => {};
    const q = (s) => document.querySelector(s);
    q('#results h2').textContent = 'You won the Coast Cup!';
    q('#results-sub').textContent = 'Medium · race 4 of 4';
    q('#results-podium').classList.add('hidden');
    q('#submit-form').style.display = 'none';
    q('#results-standings').style.display = 'none';
    q('#results .results-board').style.display = 'none';
    q('#results-podium').insertAdjacentHTML('beforebegin', `<div class="won">${window.tro('gold')}<b>Gold trophy</b></div>`);
    g.ui.resultButtons('Next cup', false);
    q('#results .panel').scrollTop = 0;
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/5.png` });
}
await Promise.all([menus(), race()]);
await browser.close();
