// Screenshots of the race HUD, the Rampage HUD and every results screen on phones, plus a check that each
// results screen's main button is on screen without scrolling. Needs `npx vite --port 5199` (and dev-api for boards).
// node scripts/hud-results-shots.mjs [out dir] [hud|results|rampage]
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';
const out = process.argv[2] ?? 'scripts/out/shots';
const only = process.argv[3];
const base = process.env.BASE ?? 'http://localhost:5199/';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const SIZES = [
  ['up', devices['iPhone 13']],
  ['se', { ...devices['iPhone SE'], viewport: { width: 320, height: 568 } }],
  ['side', devices['iPhone 13 landscape']],
  ['sidese', { ...devices['iPhone SE landscape'], viewport: { width: 568, height: 320 } }],
  ['desk', { viewport: { width: 1280, height: 720 } }],
];
const rows = [['Rival bot', 88000], ['Ada', 89100], ['Racer 1234', 90000], ['Zed', 91400]];
const want = process.env.SIZE?.split(',');
for (const [size, dev] of SIZES) {
  if (want && !want.includes(size)) continue;
  const ctx = await browser.newContext({ ...dev, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => localStorage.setItem('kr3:settings', JSON.stringify({ played: true, driftTip: true, rampageTip: true, muted: true, brakeOnce: true, name: '' })));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(size, 'ERROR', e.message));
  await page.goto(`${base}?test&bot`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game && !document.querySelector('#title').classList.contains('hidden'), null, { timeout: 90000 });
  const shot = (n) => page.screenshot({ path: `${out}/${n}-${size}.png` });
  const fold = async (n) => {
    const r = await page.evaluate(() => {
      const p = document.querySelector('#results .panel');
      const pr = p.getBoundingClientRect();
      const low = [...p.querySelectorAll('.results-actions .btn')].filter((b) => b.offsetParent && b.getBoundingClientRect().bottom > pr.bottom + 1).map((b) => b.textContent);
      return { hidden: low, scrollBy: p.scrollHeight - p.clientHeight };
    });
    console.log(size, n, r.hidden.length ? `BELOW THE FOLD: ${r.hidden.join(', ')}` : 'buttons ok', `scroll ${r.scrollBy}`);
  };
  if (!only || only === 'hud') {
    await page.evaluate(() => { const g = window.__game; g.settings.trackMap = true; g.startRace('race'); });
    await page.waitForFunction(() => window.__game.race.phase === 'racing' && window.__game.race.raceTime > 5, null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(400);
    await shot('hud-race');
    await page.evaluate(() => { const g = window.__game; g.startRace('timetrial'); });
    await page.waitForFunction(() => window.__game.race.phase === 'racing', null, { timeout: 60000 });
    await page.evaluate(() => window.__game.ui.setSplit(-420));
    await page.waitForTimeout(300);
    await shot('hud-tt');
  }
  if (!only || only === 'rampage') {
    await page.evaluate(() => window.__game.startRampage());
    await page.waitForFunction(() => window.__game.sim.rampage?.takedowns > 0, null, { timeout: 160000, polling: 30 });
    await page.waitForTimeout(150);
    await shot('ramp-hit');
    await page.waitForFunction(() => {
      const clock = document.querySelector('#hud .hud-top-left');
      return document.body.classList.contains('rampage-low') && !clock.getAnimations().length;
    }, null, { timeout: 160000, polling: 30 });
    await shot('ramp-low');
  }
  if (!only || only === 'results') {
    const state = async (n, fn) => {
      await page.evaluate(fn, rows);
      await page.waitForTimeout(1300);
      await fold(n);
      await shot(n);
    };
    await page.evaluate(() => {
      window.__board = (rows, me) => {
        const g = window.__game;
        g.ui.renderNeighbours('#results-lb', rows.map(([name, totalMs], i) => ({ rank: i + 1, me: i === me, entry: { name, totalMs, lapMs: 30000, mode: 'tt' } })), rows[me][1]);
        document.querySelector('#board-status').textContent = 'Saved as Racer 1234 · #3';
      };
      window.__game.startRace('race');
      window.__game.paused = true;
    });
    await state('res-race', (rows) => {
      const g = window.__game; g.screen = 'finished';
      const names = ['Rosa', 'Bolt', 'You', 'Juno', 'Moss', 'Tank', 'Fizz', 'Pip'];
      g.ui.showRaceResults(names.map((name, i) => ({ name, color: i, timeMs: 90000 + i * 900, you: i === 2 })), [31000, 30000, 30800]);
      g.ui.offerBoard('ask');
      window.__board(rows, 2);
    });
    await page.evaluate(() => {
      const g = window.__game;
      localStorage.removeItem('kr3:nameAsked');
      g.board.nameEntry.offer('1:31.800');
      g.board.nameEntry.setPlace('#3');
    });
    await page.waitForTimeout(700);
    await shot('res-new-entry');
    await page.evaluate(() => document.querySelector('#name-entry-skip').click());
    await state('res-gp', () => {
      const g = window.__game;
      const names = ['Rosa', 'Bolt', 'You', 'Juno', 'Moss', 'Tank', 'Fizz', 'Pip'];
      g.ui.showGrandPrix({ title: 'Grand Prix · after race 1 of 4', rows: names.map((name, i) => ({ name, color: i, points: [15, 12, 10, 8, 6, 4, 2, 1][i], gained: [15, 12, 10, 8, 6, 4, 2, 1][i], you: i === 2 })) });
      g.ui.resultButtons('Next race', false);
    });
    await state('res-tt', (rows) => {
      const g = window.__game;
      g.ui.showGrandPrix(null);
      g.ui.showResults(90000, [31000, 30000, 29000], true);
      g.ui.setResultsSub('Time Trial · Meadow Loop');
      g.ui.offerBoard('ask');
      window.__board(rows, 2);
      g.ui.challengeFriend(true, true);
      document.querySelector('#results-again').classList.remove('primary');
      const c = document.querySelector('#results-creator'); c.textContent = 'Challenge Bilal'; c.classList.remove('hidden', 'primary');
    });
    await state('res-series', () => {
      const g = window.__game;
      g.ui.showResults(90000, [31000, 30000, 29000], false);
      g.ui.showSeries({ title: 'All tracks', rows: ['Meadow Loop', 'Dune Canyon', 'Jungle Ruins', 'Alpine Pass'].map((name, i) => ({ name, ms: 90000, current: i === 3 })), totalMs: 360000, canSubmit: true });
      g.ui.offerBoard('named');
      g.ui.resultButtons('New run', false);
    });
    await state('res-daily', (rows) => {
      const g = window.__game;
      g.ui.showResults(28900, [28900], true);
      g.ui.setResultsSub('Daily · 23 Dec');
      g.ui.offerBoard('named');
      window.__board(rows, 2);
      document.querySelector('#results-daily-share').classList.remove('hidden');
      document.querySelector('#results-daily-share').classList.add('primary');
      document.querySelector('#results-again').classList.remove('primary');
      document.querySelector('#results-push').classList.remove('hidden');
    });
    await state('res-rampage', (rows) => {
      const g = window.__game;
      g.ui.showRampageResults({ score: 31, takedowns: 23, bestChain: 3, seconds: 47, walls: 9, best: 40, newBest: false, trackName: 'Scrapyard' });
      g.ui.offerBoard('ask');
      window.__board(rows, 2);
    });
  }
  await ctx.close();
}
await browser.close();
