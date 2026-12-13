// Drives the built game in headless Chromium: title screen, a race with the
// autopilot (?bot), and the results screen. Fails on console errors.
// Usage: npm run build && node e2e/smoke.mjs [baseUrl]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

/** axe-core accessibility scan of what's on screen; serious and critical issues fail the run. */
async function axeScan(page, label) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: axePath });
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  for (const v of violations) {
    const where = v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ');
    const line = `${label}: [${v.impact}] ${v.id}: ${v.help} (${where})`;
    if (v.impact === 'serious' || v.impact === 'critical') errors.push(`a11y ${line}`);
    else console.log('a11y note', line);
  }
}

const base = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const errors = [];

async function run(name, contextOptions, { fullRace, mode = 'race', track }) {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext(contextOptions);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  if (mode === 'timetrial') await serveScores(page, name);
  await page.goto(`${base}?test&bot`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
  if (track) await page.click(`[data-track="${track}"]`);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}${name}-title.png` });
  await page.click(`[data-action="${mode}"]`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}${name}-countdown.png` });
  const karts = await page.evaluate(() => window.__game.racers.length);
  if (karts !== (mode === 'race' ? 4 : 1)) errors.push(`${name}: expected ${mode === 'race' ? 4 : 1} karts, got ${karts}`);
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${out}${name}-racing.png` });
  // grab a frame mid-drift for a look at the sparks
  await page.waitForFunction(() => window.__game.kart.driftLevel >= 1, null, { timeout: 30000 }).catch(() => {});
  await page.screenshot({ path: `${out}${name}-drift.png` });
  const state = await page.evaluate(() => {
    const g = window.__game;
    return { phase: g.race?.phase, lap: g.race?.lap, s: g.proj.s, speed: Math.hypot(g.kart.vx, g.kart.vz), place: g.player.place };
  });
  console.log(name, state);
  if (fullRace) {
    await page.waitForSelector('#results:not(.hidden)', { timeout: 240000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}${name}-results.png` });
    if (mode === 'race') {
      const rows = await page.locator('#results-standings li').count();
      if (rows !== 4) errors.push(`${name}: results show ${rows} racers, expected 4`);
      if (!(await page.isVisible('#results-podium'))) errors.push(`${name}: no podium`);
    } else {
      await page.fill('#name-input', 'Bot');
      await page.click('#submit-form button');
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${out}${name}-results-submitted.png` });
      const status = await page.textContent('#submit-status');
      if (!/Saved to the global/.test(status ?? '')) errors.push(`${name}: submit said "${status}"`);
    }
    const res = await page.evaluate(() => {
      const r = window.__game.lastResult;
      return r && { totalMs: r.totalMs, lapTimes: r.lapTimes, replayBytes: r.replay ? JSON.stringify(r.replay).length : 0 };
    });
    console.log(name, 'result', res);
    if (mode === 'timetrial' && !(res?.replayBytes > 100)) errors.push(`${name}: no input replay recorded`);
    await axeScan(page, `${name} results`);
  }
  await browser.close();
}

/**
 * Stand in for /api/scores (vite preview has no functions): a POST is
 * re-simulated in Node by the same verifier the server uses, so a time
 * recorded in the browser must reproduce exactly to be "saved".
 */
async function serveScores(page, name) {
  await page.route('**/api/scores**', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fulfill({ json: { entries: [] } });
    const v = spawnSync('npx', ['tsx', 'scripts/verify-replay.ts'], { input: req.postData() ?? '', encoding: 'utf8' });
    console.log(name, 'server verification', v.stdout.trim() || v.stderr.trim());
    if (v.status === 0) return route.fulfill({ status: 201, json: { ok: true } });
    const error = (() => { try { return JSON.parse(v.stdout).error; } catch { return v.stderr; } })();
    errors.push(`${name}: server rejected the browser's replay: ${error}`);
    return route.fulfill({ status: 422, json: { error } });
  });
}

async function keyboardDrift() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => errors.push(`keyboard: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await page.click('[data-action="timetrial"]');
  // rocket start: press W right as the countdown ends
  await page.waitForFunction(() => window.__game.race.countdown < 0.06, null, { polling: 'raf' });
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(400);
  const rocket = await page.evaluate(() => window.__game.kart.boostTime);
  console.log('keyboard: rocket start boost left', rocket);
  if (!(rocket > 0)) errors.push('keyboard: pressing W on GO did not give a start boost');
  await page.waitForTimeout(2100);
  const k = () => page.evaluate(() => { const g = window.__game; return { speed: Math.hypot(g.kart.vx, g.kart.vz), drift: g.kart.driftDir, level: g.kart.driftLevel, boost: g.kart.boostTime }; });
  console.log('keyboard: after throttle', await k());
  await page.keyboard.down('KeyA');
  await page.keyboard.down('Space');
  await page.waitForTimeout(250);
  const mid = await k();
  console.log('keyboard: drifting', mid);
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyA');
  if (mid.speed < 20 || mid.drift === 0) errors.push('keyboard: W + A + Space did not start a drift');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  if (!(await page.isVisible('#pause'))) errors.push('keyboard: Esc did not pause');
  await page.screenshot({ path: `${out}keyboard-paused.png` });
  await browser.close();
}

// Real phone flow, no autopilot: the kart must accelerate on its own,
// and dragging on the left half must steer it.
async function phoneDrive() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ ...devices['iPhone 13 landscape'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`phone-drive: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await page.tap('[data-action="timetrial"]');
  await page.waitForTimeout(5000);
  const k = () => page.evaluate(() => { const g = window.__game; return { speed: Math.hypot(g.kart.vx, g.kart.vz), yaw: g.kart.yaw, steer: g.kart.steer }; });
  const moving = await k();
  console.log('phone-drive: after countdown', moving);
  if (moving.speed < 10) errors.push(`phone-drive: kart did not accelerate on its own (speed ${moving.speed.toFixed(1)})`);
  // drag right on the steering zone with a real touch pointer
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 300, id: 1 }] });
  await touch('touchStart', 150);
  for (let x = 160; x <= 230; x += 10) await touch('touchMove', x);
  await page.waitForTimeout(300);
  const steering = await k();
  await touch('touchEnd', 230);
  console.log('phone-drive: steering', steering);
  if (steering.steer < 0.3) errors.push('phone-drive: dragging right did not steer right');
  await browser.close();
}

/** Menus work from the keyboard alone, dialogs manage focus, and axe finds nothing serious. */
async function keyboardAndA11y() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => errors.push(`a11y: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await axeScan(page, 'title');
  const fail = (msg) => errors.push(`keyboard: ${msg}`);
  const focused = () => page.evaluate(() => {
    const a = document.activeElement;
    return a ? (a.dataset.action ?? a.dataset.difficulty ?? a.dataset.track ?? a.getAttribute('aria-label') ?? a.id ?? a.tagName) : null;
  });

  // radio group: one Tab stop, arrows change the choice
  await page.focus('[data-difficulty][aria-checked="true"]');
  const before = await focused();
  await page.keyboard.press('ArrowRight');
  const after = await page.evaluate(() => document.querySelector('[data-difficulty][aria-checked="true"]')?.dataset.difficulty);
  if (after === before || (await focused()) !== after) fail(`ArrowRight in Difficulty went ${before} -> ${after}`);
  const tabStops = await page.$$eval('.segmented [role="radio"]', (r) => r.filter((b) => b.tabIndex === 0).length);
  if (tabStops !== 1) fail(`Difficulty has ${tabStops} Tab stops, expected 1`);
  await page.keyboard.press('ArrowLeft');

  // Space presses a focused button; the dialog takes focus, the title behind it goes inert
  await page.focus('[data-action="how"]');
  await page.keyboard.press('Space');
  if (await page.isHidden('#how')) fail('Space on "How to play" did not open it');
  if ((await focused()) !== 'close') fail(`focus in How to play is on ${await focused()}, expected its button`);
  if (!(await page.evaluate(() => document.querySelector('#title').inert))) fail('title is not inert behind a dialog');
  await axeScan(page, 'how to play');
  await page.keyboard.press('Escape');
  if (await page.isVisible('#how')) fail('Escape did not close How to play');
  if ((await focused()) !== 'how') fail(`focus went to ${await focused()} after closing, expected the How to play button`);

  await page.focus('[data-action="leaderboard"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#lb-list li');
  await axeScan(page, 'leaderboard');
  await page.keyboard.press('Escape');

  // start a time trial from the keyboard and pause it
  await page.focus('[data-action="timetrial"]');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 10000 }).catch(() => fail('Space on Time Trial did not start a race'));
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(800);
  const speed = await page.evaluate(() => Math.hypot(window.__game.kart.vx, window.__game.kart.vz));
  await page.keyboard.up('KeyW');
  if (speed < 3) fail(`W did not drive after starting from the keyboard (speed ${speed.toFixed(1)})`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#pause:not(.hidden)', { timeout: 3000 }).catch(() => fail('Escape did not pause the race'));
  if ((await focused()) !== 'resume') fail(`pause menu focus is on ${await focused()}, expected Resume`);
  await axeScan(page, 'pause');
  await browser.close();

  // the system's reduce-motion setting is honoured
  const calm = await chromium.launch({ args: GL_ARGS });
  const ctx = await calm.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  const p2 = await ctx.newPage();
  await p2.goto(`${base}?test`);
  await p2.waitForSelector('#title:not(.hidden)');
  const motion = await p2.evaluate(() => ({ cls: document.body.classList.contains('reduce-motion'), chip: document.querySelector('[data-toggle="motion"]').getAttribute('aria-pressed') }));
  if (!motion.cls || motion.chip !== 'true') fail(`reduced motion not applied: ${JSON.stringify(motion)}`);
  await calm.close();
}

/** Chrome considers it installable, and it loads offline once visited. */
async function pwa() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pwa: ${e.message}`));
  await page.goto(base);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  if (installabilityErrors.length) errors.push(`pwa: not installable: ${JSON.stringify(installabilityErrors)}`);
  const manifest = await cdp.send('Page.getAppManifest');
  if (manifest.errors?.length) errors.push(`pwa: manifest errors: ${JSON.stringify(manifest.errors)}`);
  await ctx.setOffline(true);
  await page.reload();
  const offline = await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 }).then(() => true, () => false);
  if (!offline) errors.push('pwa: the game did not load offline');
  console.log('pwa', { installable: installabilityErrors.length === 0, offline });
  await browser.close();
}

await keyboardAndA11y();
await pwa();
await phoneDrive();
await keyboardDrift();
await run('desktop', { viewport: { width: 1280, height: 720 } }, { fullRace: process.env.FULL === '1' });
await run('desktop-tt', { viewport: { width: 1280, height: 720 } }, { fullRace: process.env.FULL === '1', mode: 'timetrial' });
await run('phone-landscape', { ...devices['iPhone 13 landscape'] }, { fullRace: false });
await run('phone-portrait', { ...devices['iPhone 13'] }, { fullRace: false });
await run('android-portrait', { ...devices['Pixel 7'] }, { fullRace: false, track: 'dune-canyon' });
await run('canyon', { viewport: { width: 1280, height: 720 } }, { fullRace: false, track: 'dune-canyon' });

if (errors.length) {
  console.error('Console errors:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('ok');
