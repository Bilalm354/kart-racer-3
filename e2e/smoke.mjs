// Drives the built game in headless Chromium: title screen, a race with the
// autopilot (?bot), and the results screen. Fails on console errors.
// Usage: npm run build && node e2e/smoke.mjs [baseUrl]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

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
      if (!/Saved/.test(status ?? '')) errors.push(`${name}: submit said "${status}"`);
    }
    const res = await page.evaluate(() => {
      const r = window.__game.lastResult;
      return r && { totalMs: r.totalMs, lapTimes: r.lapTimes, replayBytes: r.replay ? JSON.stringify(r.replay).length : 0 };
    });
    console.log(name, 'result', res);
    if (mode === 'timetrial' && !(res?.replayBytes > 100)) errors.push(`${name}: no input replay recorded`);
  }
  await browser.close();
}

async function keyboardDrift() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => errors.push(`keyboard: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await page.click('[data-action="timetrial"]');
  // rocket start: press Up right as the countdown ends
  await page.waitForFunction(() => window.__game.race.countdown < 0.06, null, { polling: 'raf' });
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(400);
  const rocket = await page.evaluate(() => window.__game.kart.boostTime);
  console.log('keyboard: rocket start boost left', rocket);
  if (!(rocket > 0)) errors.push('keyboard: pressing Up on GO did not give a start boost');
  await page.waitForTimeout(2100);
  const k = () => page.evaluate(() => { const g = window.__game; return { speed: Math.hypot(g.kart.vx, g.kart.vz), drift: g.kart.driftDir, level: g.kart.driftLevel, boost: g.kart.boostTime }; });
  console.log('keyboard: after throttle', await k());
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('Space');
  await page.waitForTimeout(250);
  const mid = await k();
  console.log('keyboard: drifting', mid);
  await page.keyboard.up('Space');
  await page.keyboard.up('ArrowLeft');
  if (mid.speed < 20 || mid.drift === 0) errors.push('keyboard: Up + Left + Space did not start a drift');
  // the key guide stays on screen during the race
  if (!(await page.isVisible('#hint'))) errors.push('keyboard: key guide not shown during the race');
  // a stored boost fires with Shift; holding A looks back
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__game.player.items = 2; });
  await page.keyboard.press('ShiftLeft');
  await page.waitForTimeout(100);
  const item = await page.evaluate(() => ({ items: window.__game.player.items, boost: window.__game.kart.boostTime }));
  console.log('keyboard: after Shift', item);
  if (item.items !== 1 || !(item.boost > 0)) errors.push('keyboard: Shift did not fire a stored boost');
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}keyboard-lookback.png` });
  const back = await page.evaluate(() => window.__game.chase.lookBack);
  const steerOnA = await page.evaluate(() => window.__game.input.read().steer);
  await page.keyboard.up('KeyA');
  if (!back) errors.push('keyboard: holding A did not look back');
  if (steerOnA !== 0) errors.push('keyboard: A still steers (WASD should be gone)');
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

// Touch options: the faded ghost stick, arrow buttons, the mute button.
async function phoneControls() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ ...devices['iPhone 13 landscape'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`phone-controls: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await page.tap('[data-action="race"]');
  await page.waitForTimeout(1200);
  const ghost = await page.evaluate(() => {
    const el = document.querySelector('#touch .stick');
    const r = el.getBoundingClientRect();
    return { opacity: Number(getComputedStyle(el).opacity), x: r.left, y: r.top, w: r.width };
  });
  console.log('phone-controls: ghost stick', ghost);
  if (!(ghost.opacity > 0.2 && ghost.opacity < 0.8)) errors.push(`phone-controls: ghost stick not faded-visible (opacity ${ghost.opacity})`);
  if (!(ghost.y > 150 && ghost.x < 200)) errors.push('phone-controls: ghost stick is not resting bottom-left');
  await page.screenshot({ path: `${out}phone-controls-ghost.png` });

  // mute from the HUD
  await page.tap('#hud [data-action="mute"]');
  const muted = await page.evaluate(() => JSON.parse(localStorage.getItem('kart-racer:settings')).muted);
  if (muted !== true) errors.push('phone-controls: HUD mute button did not mute');

  // pause menu has the sound sliders, settings switch steering to arrows
  await page.tap('#pause-btn');
  await page.waitForTimeout(200);
  const sliders = await page.locator('#pause [data-volume]').count();
  if (sliders !== 3) errors.push(`phone-controls: pause menu shows ${sliders} volume sliders, expected 3`);
  await page.tap('#pause [data-action="settings"]');
  await page.tap('[data-steer-mode="dpad"]');
  await page.tap('[data-stick-size="large"]');
  await page.screenshot({ path: `${out}phone-controls-settings.png` });
  await page.tap('#settings [data-action="close"]');
  await page.tap('[data-action="resume"]');
  await page.waitForTimeout(4000);
  const dpadBox = await page.locator('[data-touch="right"]').boundingBox();
  if (!dpadBox) errors.push('phone-controls: no right arrow button in arrows mode');
  else {
    const cdp = await ctx.newCDPSession(page);
    const x = dpadBox.x + dpadBox.width / 2;
    const y = dpadBox.y + dpadBox.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 2 }] });
    await page.waitForTimeout(300);
    const steer = await page.evaluate(() => window.__game.kart.steer);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    console.log('phone-controls: arrow steer', steer);
    if (steer < 0.3) errors.push('phone-controls: holding the right arrow did not steer right');
  }
  await page.screenshot({ path: `${out}phone-controls-dpad.png` });
  await browser.close();
}

await phoneDrive();
await phoneControls();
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
