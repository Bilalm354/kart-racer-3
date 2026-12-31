// Drives the built game in headless Chromium: title screen, a race with the
// autopilot (?bot), and the results screen. Fails on console errors.
// Usage: npm run build && node e2e/smoke.mjs [baseUrl]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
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

/** The setup screen's visible step's Next / Play (every step has its own). */
const NEXT = '#setup .setup-step:not(.hidden) [data-action="next"]';
const GO = '#setup .setup-step:not(.hidden) [data-action="go"]';
const BACK = '#setup .setup-step:not(.hidden) [data-action="back"]';

/**
 * Title card (Quick race / Time Trial) → track step: tap selects, Next →
 * difficulty (Quick race) or the board (Time Trial), then Play. kind 'gp': Grand Prix / All tracks. No track: the current one.
 */
/** A finger swipe sideways (dx px) on an element, as touch pointer events. */
async function swipe(page, sel, dx) {
  await page.$eval(sel, async (el, dx) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const ev = (type, cx) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: cx, clientY: y }));
    ev('pointerdown', x);
    for (let i = 1; i <= 8; i++) {
      ev('pointermove', x + (dx * i) / 8);
      await new Promise((f) => setTimeout(f, 16));
    }
    ev('pointerup', x + dx);
  }, dx);
}

/** The daily board moved to a day after a swipe, ◀ ▶ or ←/→. */
function dayIs(page, id) {
  return page
    .waitForFunction((id) => window.__game.world.def.id === id, id, { timeout: 5000 })
    .then(() => true, () => false);
}

async function startMode(page, mode, { tap = false, track, kind, cup } = {}) {
  const act = (sel) => (tap ? page.tap(sel) : page.click(sel));
  await openSetupTracks(page, mode, tap);
  if (kind === 'gp') await act('#setup [data-choice="all"]');
  else await act(track ? `#setup [data-track="${track}"]` : '#setup .setup-tracks .track-card.current');
  await setupToPlay(page, tap, cup);
}

/** From the track step: Next (cup, difficulty or board), Play. */
async function setupToPlay(page, tap = false, cup = null) {
  const act = (sel) => (tap ? page.tap(sel) : page.click(sel));
  await act(NEXT);
  await page.waitForSelector('#setup :is([data-step="cup"], [data-step="difficulty"], [data-step="board"]):not(.hidden)');
  // Grand Prix: the cup first (the one picked last, or `cup`)
  if (await page.isVisible('#setup [data-step="cup"]')) {
    if (cup) await act(`#setup [data-cup="${cup}"]`);
    await act(NEXT);
  }
  await act(GO);
}

/** Title card → the 2x2 track grid (the first step). */
async function openSetupTracks(page, mode, tap = false) {
  const act = (sel) => (tap ? page.tap(sel) : page.click(sel));
  await act(`#title [data-action="${mode === 'race' ? 'quick' : 'trial'}"]`);
  await page.waitForSelector('#setup [data-step="track"]:not(.hidden)');
}

/** The Challenges dialog (create, my challenges, race the creator) has no button any more; open it through ?test. */
async function openChallenges(page) {
  await page.evaluate(() => window.__game.openChallenges());
  await page.waitForSelector('#challenge:not(.hidden)');
}

async function run(name, contextOptions, { fullRace, mode = 'race', track }) {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext(contextOptions);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  if (fullRace) await serveScores(page, name);
  // no scores server in a short run: answer like a deploy without a database, not a 502
  else await page.route('**/api/scores**', (r) => r.fulfill({ json: { configured: false } }));
  await page.goto(`${base}?test&bot`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}${name}-title.png` });
  await startMode(page, mode, { track });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}${name}-countdown.png` });
  const karts = await page.evaluate(() => window.__game.racers.length);
  if (karts !== (mode === 'race' ? 8 : 1)) errors.push(`${name}: expected ${mode === 'race' ? 8 : 1} karts, got ${karts}`);
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${out}${name}-racing.png` });
  // on touch screens the speedo must stay clear of the touch buttons (upright phones put it up top)
  const clash = await page.evaluate(() => {
    if (!document.body.classList.contains('is-touch')) return null;
    const a = document.querySelector('.hud-bottom').getBoundingClientRect();
    return [...document.querySelectorAll('#touch .touch-btn, #touch .stick')].some((el) => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    });
  });
  if (clash) errors.push(`${name}: speedometer overlaps the touch controls`);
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
      if (rows !== 8) errors.push(`${name}: results show ${rows} racers, expected 8`);
      // CPU times are filled in at once (re-run in the background), nobody left "racing…"
      await page.waitForFunction(() => ![...document.querySelectorAll('#results-standings li')].some((l) => /racing/.test(l.textContent)), null, { timeout: 5000 })
        .catch(() => errors.push(`${name}: CPU times not filled in on the results`));
      if (!(await page.isVisible('#results-podium'))) errors.push(`${name}: no podium`);
    }
    // a race's total goes on the board too, checked by the same verifier as the server
    // (?bot waits for the button; real players' runs post by themselves)
    await page.fill('#name-input', 'Bot');
    await page.click('#submit-form button');
    await page.waitForFunction(() => /Saved|Could not|reproduce|not/.test(document.querySelector('#board-status').textContent), null, { timeout: 20000 });
    await page.screenshot({ path: `${out}${name}-results-submitted.png` });
    const status = await page.textContent('#board-status');
    if (!/^Saved as /.test(status ?? '')) errors.push(`${name}: submit said "${status}"`);
    const res = await page.evaluate(() => {
      const r = window.__game.lastResult;
      return r && { totalMs: r.totalMs, lapTimes: r.lapTimes, replayBytes: r.replay ? JSON.stringify(r.replay).length : 0 };
    });
    console.log(name, 'result', res);
    if (!(res?.replayBytes > 100)) errors.push(`${name}: no input replay recorded`);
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
  // no creator server in these runs (it starts with the challenge part): "no creator lap here", not a 502
  await page.route('**/api/creator**', (route) => route.fulfill({ json: { ruleset: 'none', lapMs: null } }));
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
  await startMode(page, 'timetrial');
  // rocket start: press boost (Shift) right as the countdown ends
  await page.waitForFunction(() => window.__game.race.countdown < 0.06, null, { polling: 'raf' });
  // no ↑: the kart accelerates on its own with a keyboard too
  await page.keyboard.press('ShiftLeft');
  await page.waitForTimeout(400);
  const rocket = await page.evaluate(() => window.__game.kart.boostTime);
  console.log('keyboard: rocket start boost left', rocket);
  if (!(rocket > 0)) errors.push('keyboard: pressing Shift on GO did not give a start boost');
  await page.waitForTimeout(2100);
  const k = () => page.evaluate(() => { const g = window.__game; return { speed: Math.hypot(g.kart.vx, g.kart.vz), drift: g.kart.driftDir, level: g.kart.driftLevel, boost: g.kart.boostTime }; });
  console.log('keyboard: after throttle', await k());
  // a first race: the drift tip shows as the first hairpin comes up (brought forward here), worded for the keyboard
  await page.evaluate(() => { const g = window.__game; g.driftTip.hairpin = g.sim.progress(g.player) + 60; });
  await page.waitForSelector('#drift-tip:not(.hidden)', { timeout: 3000 }).catch(() => errors.push('keyboard: no drift tip before the first hairpin'));
  const tipText = await page.textContent('#drift-tip');
  if (tipText !== 'Hold Space + steer') errors.push(`keyboard: drift tip says "${tipText}"`);
  if (!(await page.evaluate(() => JSON.parse(localStorage.getItem('kart-racer:settings')).driftTip))) errors.push('keyboard: the drift tip was not saved as shown');
  await page.screenshot({ path: `${out}keyboard-drift-tip.png` });
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('Space');
  await page.waitForTimeout(250);
  const mid = await k();
  console.log('keyboard: drifting', mid);
  await page.keyboard.up('Space');
  await page.keyboard.up('ArrowLeft');
  if (mid.speed < 20 || mid.drift === 0) errors.push('keyboard: Up + Left + Space did not start a drift');
  if (await page.isVisible('#drift-tip')) errors.push('keyboard: the drift tip stays up while drifting');
  // shown once: the next race has none
  if (await page.evaluate(() => window.__game.driftTip.state !== 'done')) errors.push('keyboard: the drift tip is still armed');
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
  await startMode(page, 'timetrial', { tap: true });
  // the BOOST button pulses during the countdown; tapping it on GO is the rocket start
  await page.waitForFunction(() => window.__game.race.countdown < 0.06, null, { polling: 'raf' });
  if (!(await page.evaluate(() => document.querySelector('[data-touch="item"]').classList.contains('cue')))) errors.push('phone-drive: BOOST button is not cued during the countdown');
  // page.tap lands ~0.6 s late under software GL, past the window: press the button directly
  await page.evaluate(() => document.querySelector('[data-touch="item"] .item-label').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
  await page.waitForTimeout(300);
  if (!(await page.evaluate(() => window.__game.kart.boostTime > 0))) errors.push('phone-drive: tapping BOOST on GO did not give a rocket start');
  await page.waitForTimeout(4500);
  if (!(await page.isVisible('[data-touch="brake"]'))) errors.push('phone-drive: BRAKE button does not show by default');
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
  // a first race on a phone: the drift tip names the DRIFT button, which pulses
  await page.evaluate(() => { const g = window.__game; g.driftTip.hairpin = g.sim.progress(g.player) + 60; });
  await page.waitForSelector('#drift-tip:not(.hidden)', { timeout: 3000 }).catch(() => errors.push('phone-drive: no drift tip before the first hairpin'));
  if ((await page.textContent('#drift-tip')) !== 'Hold DRIFT + steer') errors.push(`phone-drive: drift tip says "${await page.textContent('#drift-tip')}"`);
  if (!(await page.evaluate(() => document.querySelector('[data-touch="drift"]').classList.contains('drift-cue')))) errors.push('phone-drive: DRIFT button not cued with the tip');
  await page.screenshot({ path: `${out}phone-drift-tip.png` });
  // sitting on a stored boost: the BOOST button gets a TAP! bubble
  await page.evaluate(() => { window.__game.sim.player.items = 1; });
  await page.waitForFunction(() => document.querySelector('[data-touch="item"] .item-tip.show')?.textContent === 'TAP!', null, { timeout: 6000 })
    .catch(() => errors.push('phone-drive: no TAP! bubble on BOOST while holding a boost'));
  // stopped against a barrier (engine stalled so the wall glance can't drive it off): with BRAKE off
  // in Settings it pops up in LOOK BACK's place, pulsing, with "Hold BRAKE to reverse"; holding it backs off
  await page.evaluate(() => window.__game.input.showBrake(false));
  await page.evaluate(() => {
    const g = window.__game, r = g.sim.player, path = g.sim.path, s = r.proj.s, f = path.frameAt(s);
    const lat = path.def.width / 2;
    Object.assign(r.kart, { x: f.x + f.rx * lat, z: f.z + f.rz * lat, vx: 0, vz: 0, yaw: path.yawAt(s) - Math.PI / 2, stallTime: 30 });
    r.world.teleport(r.kart.x, 0, r.kart.z);
  });
  await page.waitForFunction(() => document.querySelector('#drift-tip')?.textContent === 'Hold BRAKE to reverse', null, { timeout: 5000 })
    .catch(() => errors.push('phone-drive: no "Hold BRAKE to reverse" tip when stuck on a wall'));
  const pop = await page.evaluate(() => {
    const b = document.querySelector('[data-touch="brake"]');
    return { shown: !b.classList.contains('hidden'), cued: b.classList.contains('drift-cue'), look: getComputedStyle(document.querySelector('[data-touch="look"]')).visibility };
  });
  if (!pop.shown) errors.push('phone-drive: BRAKE did not pop up when stuck');
  if (!pop.cued) errors.push('phone-drive: BRAKE button not cued when stuck');
  if (pop.look !== 'hidden') errors.push('phone-drive: LOOK BACK still shows under the popped-up BRAKE');
  await page.screenshot({ path: `${out}phone-stuck-tip.png` });
  const brakeBtn = (type) => page.evaluate((t) => document.querySelector('[data-touch="brake"]').dispatchEvent(new PointerEvent(t, { bubbles: true, pointerType: 'touch' })), type);
  await brakeBtn('pointerdown');
  await page.waitForTimeout(700);
  const backing = await page.evaluate(() => { const g = window.__game; return Math.sin(g.kart.yaw) * g.kart.vx + Math.cos(g.kart.yaw) * g.kart.vz; });
  await brakeBtn('pointerup');
  if (backing > -1) errors.push(`phone-drive: holding BRAKE did not reverse (speed ${backing.toFixed(1)})`);
  await page.evaluate(() => { window.__game.sim.player.kart.stallTime = 0; });
  await page.waitForFunction(() => document.querySelector('[data-touch="brake"]').classList.contains('hidden'), null, { timeout: 6000 })
    .catch(() => errors.push('phone-drive: BRAKE did not hide again once driving'));
  await browser.close();
}

/** Menus work from the keyboard alone, dialogs manage focus, and axe finds nothing serious. */
/**
 * Results naming: an unnamed player gets the name box, a named one only a
 * "Change name" link to Settings; a slower lap never says "Saved".
 */
/** Every results button is on screen without scrolling (they're pinned), and "More" shows exactly when there is more. */
async function pinnedButtons(page, name) {
  await page.waitForTimeout(150);
  const r = await page.evaluate(() => {
    const p = document.querySelector('#results .panel');
    const bottom = Math.min(p.getBoundingClientRect().bottom, innerHeight);
    const low = [...p.querySelectorAll('.results-actions .btn')].filter((b) => b.offsetParent && b.getBoundingClientRect().bottom > bottom + 1);
    return { low: low.map((b) => b.textContent), left: p.scrollHeight - p.clientHeight - p.scrollTop, more: !document.querySelector('#results-more').classList.contains('hidden') };
  });
  if (r.low.length) errors.push(`${name}: results buttons below the fold: ${r.low.join(', ')}`);
  if (r.more !== r.left > 16) errors.push(`${name}: the More pill is ${r.more ? 'on' : 'off'} with ${r.left} px left to scroll`);
}

async function resultsNaming() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const page = await browser.newPage({ viewport: { width: 400, height: 860 } });
  page.on('pageerror', (e) => errors.push(`naming: ${e.message}`));
  const fail = (msg) => errors.push(`naming: ${msg}`);
  await page.goto(`${base}?test`);
  await page.waitForFunction(() => window.__game && !document.querySelector('#title').classList.contains('hidden'));
  const finish = (name, lapMs) => page.evaluate(async ({ name, lapMs }) => {
    const g = window.__game;
    g.settings.name = name;
    g.lastResult = { board: { mode: 'bots', difficulty: 'normal' }, lapTimes: [lapMs + 1000, lapMs, lapMs + 2000], totalMs: 3 * lapMs + 3000 };
    g.screen = 'finished';
    g.ui.show('results');
    g.board.offerBoard();
    await new Promise((r) => setTimeout(r, 800));
  }, { name, lapMs });
  const shown = (sel) => page.evaluate((sel) => !document.querySelector(sel).classList.contains('hidden'), sel);
  const status = () => page.textContent('#board-status');
  // the first run on a board: NEW ENTRY! over the results, once
  await finish('', 32000);
  if (!(await shown('#name-entry'))) fail('no NEW ENTRY! card on the first posted run');
  if ((await page.evaluate(() => document.activeElement?.id)) !== 'name-entry-input') fail('NEW ENTRY! should put a keyboard in the name box');
  if (!/^#\d+ · /.test(await page.textContent('#name-entry-result'))) fail(`NEW ENTRY! shows "${await page.textContent('#name-entry-result')}"`);
  await axeScan(page, 'results: NEW ENTRY!');
  await page.evaluate(() => window.__game.ui.show('results'));
  if (!(await shown('#name-entry'))) fail('a refresh of the results closed NEW ENTRY!');
  await page.click('#name-entry-skip');
  if ((await shown('#name-entry')) || (await shown('#submit-form')) || !(await shown('#board-rename'))) fail('Skip should leave only the Add your name link');
  // a slower run: nothing posts, so only the link; it opens the box
  await finish('', 33000);
  if ((await shown('#name-entry')) || (await shown('#submit-form'))) fail('a run that does not post should not ask for a name');
  await page.click('#board-rename');
  if ((await page.evaluate(() => document.activeElement?.id)) !== 'name-input') fail('Add your name should open the name box');
  await finish('', 30000);
  if (await shown('#name-entry')) fail('NEW ENTRY! came back after Skip');
  // rivals finishing refresh the results: that must not take the focus off someone typing
  await page.focus('#name-input');
  await page.evaluate(() => window.__game.ui.show('results'));
  if ((await page.evaluate(() => document.activeElement?.id)) !== 'name-input') fail('a results refresh took the focus off the name box');
  if (!(await shown('#submit-form')) || (await shown('#board-rename'))) fail('an unnamed player should get the name box on results');
  await pinnedButtons(page, 'naming');
  await axeScan(page, 'results: name box');
  await page.fill('#name-input', 'Namey');
  await page.click('#submit-form button');
  await page.waitForFunction(() => /Namey/.test(document.querySelector('#board-status').textContent));
  if ((await shown('#submit-form')) || !(await shown('#board-rename'))) fail('after naming, the box should give way to Change name');
  // a new player quicker than the server: the name typed while the run still posts renames that row
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (/nameAsked|posted:/.test(k)) localStorage.removeItem(k);
    const lb = window.__game.board.leaderboard;
    const real = lb.submit.bind(lb);
    window.__posts = [];
    lb.submit = async (id, e) => { window.__posts.push([e.name, e.was]); await new Promise((r) => setTimeout(r, 1500)); return real(id, e); };
  });
  await finish('', 29000);
  await page.fill('#name-entry-input', 'Quick');
  await page.press('#name-entry-input', 'Enter');
  await page.waitForFunction(() => /as Quick/.test(document.querySelector('#board-status').textContent), null, { timeout: 8000 }).catch(() => fail('the name typed in NEW ENTRY! was not saved'));
  const posts = await page.evaluate(() => window.__posts);
  if (posts.length !== 2 || posts[1][0] !== 'Quick' || posts[1][1] !== posts[0][0]) fail(`naming mid-post sent ${JSON.stringify(posts)}`);
  await finish('Quick', 31000);
  if (await shown('#submit-form')) fail('a named player should not see the name box');
  if (/Saved/.test(await status())) fail(`a slower lap said "${await status()}"`);
  await page.click('#board-rename');
  await page.waitForSelector('#settings:not(.hidden)');
  if ((await page.evaluate(() => document.activeElement?.id)) !== 'settings-name') fail('Change name should focus the Settings name box');
  await page.fill('#settings-name', 'Renamed');
  await page.press('#settings-name', 'Tab');
  if ((await page.evaluate(() => window.__game.settings.name)) !== 'Renamed') fail('the Settings name box did not save');
  await browser.close();
}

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

  // Quick race opens the setup screen (track step) with focus on Next; the title behind goes inert
  await page.focus('#title [data-action="quick"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#setup [data-step="track"]:not(.hidden)');
  if ((await focused()) !== 'next') fail(`focus in the setup screen is on ${await focused()}, expected Next`);
  if (!(await page.evaluate(() => document.querySelector('#title').inert))) fail('title is not inert behind the setup screen');
  if (await page.isVisible('.setup-mode')) fail('the Race / Time Trial toggle is back');
  // tapping a track, Grand Prix, Random or the Daily only selects it: one checked, nothing starts
  const checked = () => page.$$eval('#setup .setup-course [aria-checked="true"]', (r) => r.map((b) => b.dataset.track ?? b.dataset.choice));
  const other = await page.$eval('#setup .setup-tracks .track-card:not(.current)', (b) => b.dataset.track);
  await page.click(`#setup [data-track="${other}"]`);
  if ((await checked()).join() !== other) fail(`tapping ${other} checked ${await checked()}`);
  for (const c of ['all', 'random', 'daily']) {
    await page.click(`#setup [data-choice="${c}"]`);
    if ((await checked()).join() !== c) fail(`tapping ${c} checked ${await checked()}`);
  }
  // the Daily row's arrows: no day after today, an older day selects the daily
  if (!(await page.isDisabled('#setup [data-day="1"]'))) fail('the Daily row can go past today');
  await page.click(`#setup [data-track="${other}"]`);
  if (await page.isEnabled('#setup [data-day="-1"]')) {
    await page.click('#setup [data-day="-1"]');
    if ((await checked()).join() !== 'daily') fail(`the day arrow checked ${await checked()}, expected the daily`);
    if (/^Today/.test(await page.textContent('#setup-daily-day'))) fail('the day arrow did not change the day');
    await page.click('#setup [data-day="1"]');
  }
  if (await page.isHidden('#setup [data-step="track"]') || (await page.evaluate(() => window.__game.screen)) !== 'title') fail('a tap on the track step started something');
  await page.click(`#setup [data-track="${other}"]`);
  const courseStops = await page.$$eval('#setup .setup-course [role="radio"]', (r) => r.filter((b) => b.tabIndex === 0).length);
  if (courseStops !== 1) fail(`the track choices have ${courseStops} Tab stops, expected 1`);
  if (await page.isVisible('#lb-list')) fail('Quick race shows a leaderboard');
  await axeScan(page, 'setup: tracks');
  // Next: difficulty (no kart step), three cards, focus on Play
  await page.focus(NEXT);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#setup [data-step="difficulty"]:not(.hidden)');
  if ((await focused()) !== 'go') fail(`focus on the difficulty step is on ${await focused()}, expected Play`);
  // the kart is only a chip here: it opens the Garage over setup, Escape comes back to the same step
  await page.click('#setup .setup-garage');
  await page.waitForSelector('#garage:not(.hidden)');
  await page.click('#garage [data-livery="flames"]');
  await page.fill('#kart-number', '44');
  const look = await page.evaluate(() => [window.__game.settings.kartLivery, window.__game.settings.kartNumber]);
  if (look[0] !== 'flames' || look[1] !== 44) fail(`kart look not saved: ${look}`);
  await page.click('#garage [data-livery="none"]');
  await page.fill('#kart-number', '');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#garage', { state: 'hidden' });
  if (await page.isHidden('#setup [data-step="difficulty"]')) fail('closing the Garage did not return to the difficulty step');
  // radio group: one Tab stop, arrows change the choice
  await page.focus('[data-difficulty][aria-checked="true"]');
  const before = await focused();
  await page.keyboard.press('ArrowDown');
  const after = await page.evaluate(() => document.querySelector('[data-difficulty][aria-checked="true"]')?.dataset.difficulty);
  if (after === before || (await focused()) !== after) fail(`ArrowDown in Difficulty went ${before} -> ${after}`);
  const tabStops = await page.$$eval('[data-difficulty]', (r) => r.filter((b) => b.tabIndex === 0).length);
  if (tabStops !== 1) fail(`Difficulty has ${tabStops} Tab stops, expected 1`);
  await page.keyboard.press('ArrowUp');
  await axeScan(page, 'setup: difficulty');
  // Escape steps back, then closes
  await page.keyboard.press('Escape');
  if (await page.isHidden('#setup [data-step="track"]')) fail('Escape on the difficulty step did not go back to the track step');
  await page.keyboard.press('Escape');
  if (await page.isVisible('#setup')) fail('Escape did not close the setup screen');
  if ((await focused()) !== 'quick') fail(`focus went to ${await focused()} after closing setup, expected Quick race`);

  // Time Trial (its own title card): track, then the track's leaderboard
  await openSetupTracks(page, 'timetrial');
  // the Daily row is here too: today's daily goes to its 1-lap board with the day's map
  if (await page.isHidden('#setup .setup-daily-row')) fail('Time Trial hides the Daily row');
  await page.click('#setup [data-choice="daily"]');
  await page.click(NEXT);
  await page.waitForSelector('#daily-extras:not(.hidden)');
  await page.click(BACK);
  await page.click('#setup .setup-tracks .track-card');
  await page.click(NEXT);
  await page.waitForSelector('#lb-list li');
  if ((await focused()) !== 'go') fail(`focus on the board step is on ${await focused()}, expected Play`);
  await axeScan(page, 'setup: time trial');
  // one board of 3-lap totals: no Best laps tab
  if (await page.$('.lb-tabs')) fail('the setup board still has tabs');
  for (let i = 0; i < 2; i++) await page.keyboard.press('Escape');
  if (await page.isVisible('#setup')) fail('two Escapes did not close the Time Trial setup');

  // Garage (title corner): the kart editor's only home
  await page.focus('#title [data-action="garage"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#garage:not(.hidden)');
  if ((await focused()) !== 'close') fail(`focus in the Garage is on ${await focused()}, expected Done`);
  if (!(await page.isVisible('#garage #kart-editor .kart-picker'))) fail('the Garage has no kart editor');
  await axeScan(page, 'garage');
  await page.click('#garage [data-livery="stripes"]');
  if ((await page.evaluate(() => window.__game.settings.kartLivery)) !== 'stripes') fail('livery picked in the Garage was not saved');
  await page.click('#garage [data-toggle="plate"]');
  if (!(await page.evaluate(() => window.__game.settings.kartPlate))) fail('name plate toggle was not saved');
  // unnamed: the plate's name box opens with a nudge and takes focus
  if (!(await page.isVisible('#plate-name'))) fail('the name plate has no name box');
  if ((await page.evaluate(() => document.activeElement?.id)) !== 'plate-name') fail('an unnamed plate did not focus its name box');
  if (!/Racer \d{4}/.test((await page.textContent('#plate-hint')) ?? '')) fail('an unnamed plate gives no nudge');
  await axeScan(page, 'garage: name plate');
  await page.screenshot({ path: `${out}garage.png` });
  await page.fill('#plate-name', 'Plato');
  await page.press('#plate-name', 'Enter');
  if ((await page.evaluate(() => window.__game.settings.name)) !== 'Plato') fail('the plate name box did not set the board name');
  if (await page.isVisible('#plate-hint')) fail('the plate nudge stayed after naming');
  await page.click('#garage [data-toggle="plate"]');
  if (await page.isVisible('#plate-name')) fail('the plate name box stayed with the plate off');
  await page.click('#garage [data-livery="none"]');
  await page.keyboard.press('Escape');
  if (await page.isVisible('#garage')) fail('Escape did not close the Garage');
  if ((await focused()) !== 'garage') fail(`focus went to ${await focused()} after closing the Garage, expected the Garage button`);
  // setup has no kart step: the track step shows no kart and no Garage chip
  await page.click('#title [data-action="quick"]');
  await page.waitForSelector('#setup:not(.hidden)');
  if (await page.$('#setup #kart-editor')) fail('the kart editor is in the setup screen');
  if (await page.isVisible('#setup .setup-garage')) fail('the Garage chip shows on the track step');
  await page.keyboard.press('Escape');

  // Settings (the gear): radio groups, sliders, options; How to play opens on top of it
  await page.focus('#title [data-action="settings"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#settings:not(.hidden)');
  await axeScan(page, 'settings');
  // the BRAKE touch button is on by default; the Settings switch hides it (it still pops up when stuck)
  const brakeShown = () => page.evaluate(() => !document.querySelector('[data-touch="brake"]').classList.contains('hidden'));
  if (!(await brakeShown())) fail('the BRAKE button does not show by default');
  await page.click('[data-toggle="brake"]');
  if (await brakeShown()) fail('the Brake button setting did not hide BRAKE');
  await page.click('[data-toggle="brake"]');
  await page.focus('#settings [data-action="how"]');
  await page.keyboard.press('Space');
  if (await page.isHidden('#how')) fail('Space on "How to play" did not open it');
  if ((await focused()) !== 'close') fail(`focus in How to play is on ${await focused()}, expected its button`);
  if (!(await page.evaluate(() => document.querySelector('#settings').inert))) fail('Settings is not inert behind How to play');
  await axeScan(page, 'how to play');
  await page.keyboard.press('Escape');
  if (await page.isVisible('#how')) fail('Escape did not close How to play');
  if ((await focused()) !== 'how') fail(`focus went to ${await focused()} after closing, expected the How to play button`);
  await page.keyboard.press('Escape');
  if (await page.isVisible('#settings')) fail('Escape did not close Settings');

  // the title's Daily card goes straight to today's board: start it from the keyboard and pause it
  await page.focus('#title [data-action="daily"]');
  await page.keyboard.press('Space');
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)');
  if (!/^daily-/.test(await page.evaluate(() => window.__game.world.def.id))) fail('the Daily card did not load the daily track');
  await page.keyboard.press('Enter'); // Play
  await page.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 10000 }).catch(() => fail('Space on the Daily card did not start a race'));
  await page.waitForTimeout(800);
  const speed = await page.evaluate(() => Math.hypot(window.__game.kart.vx, window.__game.kart.vz));
  if (speed < 3) fail(`the kart did not drive itself after starting from the keyboard (speed ${speed.toFixed(1)})`);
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
  // Install app: an iPhone (Safari has no install prompt) gets the Add to Home Screen steps
  const ios = await browser.newContext({ ...devices['iPhone 13'] });
  const ip = await ios.newPage();
  ip.on('pageerror', (e) => errors.push(`pwa iphone: ${e.message}`));
  await ip.goto(base);
  await ip.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
  await ip.click('.title-links [data-action="install"]');
  await ip.waitForSelector('#install:not(.hidden)', { timeout: 5000 }).catch(() => errors.push('pwa: iPhone Install app did not open the steps'));
  await axeScan(ip, 'install steps');
  await ip.keyboard.press('Escape');
  if (!(await ip.waitForSelector('#install', { state: 'hidden', timeout: 3000 }).then(() => true, () => false))) errors.push('pwa: Escape did not close the install steps');
  await browser.close();
}

// Touch options: the fixed stick (the default), no arrow buttons, the mute button (sound starts off).
async function phoneControls() {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ ...devices['iPhone 13 landscape'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`phone-controls: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await startMode(page, 'race', { tap: true });
  await page.waitForTimeout(1200);
  const ghost = await page.evaluate(() => {
    const el = document.querySelector('#touch .stick');
    const r = el.getBoundingClientRect();
    return { opacity: Number(getComputedStyle(el).opacity), x: r.left, y: r.top, w: r.width };
  });
  console.log('phone-controls: fixed stick', ghost);
  if (!(ghost.opacity >= 0.7)) errors.push(`phone-controls: fixed stick not clearly visible (opacity ${ghost.opacity})`);
  if (!(ghost.y + ghost.w / 2 > 195 && ghost.x < 200)) errors.push('phone-controls: fixed stick is not bottom-left');
  // the stick scales with the screen (ui/touchLayout.ts): at least the old fixed 156 px on this phone
  if (!(ghost.w >= 150)) errors.push(`phone-controls: stick is ${ghost.w}px wide, expected about 156px or more`);
  await page.screenshot({ path: `${out}phone-controls-ghost.png` });

  // the race's top bar is just pause: mute and full screen live in the pause menu
  const hudButtons = await page.locator('#hud .hud-buttons button').count();
  if (hudButtons !== 1) errors.push(`phone-controls: ${hudButtons} buttons in the race's top bar, expected only pause`);
  // BRAKE shows by default, beside DRIFT
  if (await page.evaluate(() => document.querySelector('[data-touch="brake"]').classList.contains('hidden')))
    errors.push('phone-controls: BRAKE does not show by default');

  // pause menu has the sound sliders and mute; sound starts off and its button turns it on; settings offer no arrow buttons
  await page.tap('#pause-btn');
  await page.waitForTimeout(200);
  await page.tap('#pause [data-action="mute"]');
  const muted = await page.evaluate(() => JSON.parse(localStorage.getItem('kart-racer:settings')).muted);
  if (muted !== false) errors.push('phone-controls: pause menu mute button did not turn sound on');
  const sliders = await page.locator('#pause [data-volume]').count();
  if (sliders !== 3) errors.push(`phone-controls: pause menu shows ${sliders} volume sliders, expected 3`);
  // the whole pause menu fits a phone on its side, no scrolling to reach a button
  const pauseFits = await page.evaluate(() => { const p = document.querySelector('#pause .panel'); return p.scrollHeight <= p.clientHeight + 1; });
  if (!pauseFits) errors.push('phone-controls: pause menu does not fit a landscape phone without scrolling');
  if (!(await page.textContent('#pause-info'))?.includes('Lap')) errors.push('phone-controls: pause menu does not say which lap');
  await page.tap('#pause [data-action="settings"]');
  const steerModes = await page.locator('[data-steer-mode]').count();
  if (steerModes !== 2) errors.push(`phone-controls: ${steerModes} steering options, expected 2 (no arrows)`);
  await page.screenshot({ path: `${out}phone-controls-settings.png` });
  await page.tap('#settings [data-action="close"]');
  await page.tap('[data-action="resume"]');
  await browser.close();
}

/** The title on a phone on its side: logo, every card, the links and the corner buttons all inside the screen. */
async function titleFits(page, label) {
  await page.waitForTimeout(250);
  const off = await page.evaluate(() => {
    const els = ['.logo', '.tagline', '.title-main', '.mode-card', '.title-links .link-btn:not(.hidden)', '.title-corner .icon-btn', '.credit'];
    return els.flatMap((sel) => [...document.querySelectorAll(`#title ${sel}`)].filter((el) => el.offsetParent).map((el) => {
      const r = el.getBoundingClientRect();
      const out = Math.max(-r.top, -r.left, r.bottom - innerHeight, r.right - innerWidth);
      return out > 1 ? `${sel} by ${Math.round(out)}px` : null;
    })).filter(Boolean);
  });
  if (off.length) errors.push(`landscape: the title runs off screen on an ${label} on its side: ${off.join(', ')}`);
}

/** A phone on its side: every setup step, the Garage, Settings and the online home fit without scrolling; callouts stay on one line. */
async function landscapeMenus() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const ctx = await browser.newContext({ ...devices['iPhone 13 landscape'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`landscape: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await titleFits(page, 'iPhone 13');
  const fits = async (label, sel) => {
    await page.waitForTimeout(250);
    const r = await page.evaluate((sel) => {
      const panel = document.querySelector(`${sel} .panel`);
      const btn = [...panel.querySelectorAll('.btn.primary')].find((b) => b.offsetParent);
      const b = btn?.getBoundingClientRect();
      return { over: panel.scrollHeight - panel.clientHeight, inView: !!b && b.top >= 0 && b.bottom <= innerHeight };
    }, sel);
    if (r.over > 2 || !r.inView) errors.push(`landscape: ${label} does not fit a phone on its side (${r.over}px to scroll, primary button in view: ${r.inView})`);
  };
  const close = () => page.keyboard.press('Escape');
  await page.tap('#title [data-action="settings"]'); await fits('Settings', '#settings'); await close();
  await page.tap('#title [data-action="garage"]'); await fits('Garage', '#garage'); await close();
  await page.tap('#title [data-action="live-open"]'); await fits('online home', '#live'); await close();
  await page.tap('#title [data-action="rampage"]'); await fits('Rampage board', '#setup'); await close();
  await page.tap('#title [data-action="school"]'); await fits('driving school', '#setup'); await close();
  await page.tap('#title [data-action="daily"]'); await fits('Daily board', '#setup'); await close();
  await page.waitForTimeout(250);
  await openSetupTracks(page, 'trial', true);
  await fits('track step (Time Trial)', '#setup');
  await close();
  await page.waitForTimeout(250);
  await openSetupTracks(page, 'race', true);
  await fits('track step (Quick race)', '#setup');
  await page.tap('#setup [data-choice="all"]');
  await page.tap(NEXT);
  await fits('cup step', '#setup');
  await page.screenshot({ path: `${out}landscape-cups.png` });
  await page.tap(BACK);
  await page.tap('#setup .setup-tracks .track-card');
  await page.tap(NEXT);
  await page.waitForSelector('#setup [data-step="difficulty"]:not(.hidden)');
  await fits('difficulty step', '#setup');
  // Back and the yellow button side by side, the yellow one on the right
  const row = await page.evaluate(() => {
    const [back, next] = ['back', 'go'].map((a) => document.querySelector(`#setup [data-step="difficulty"] [data-action="${a}"]`).getBoundingClientRect());
    return Math.abs(back.top - next.top) < 2 && back.right <= next.left;
  });
  if (!row) errors.push('landscape: setup buttons are not side by side with the yellow one on the right');
  await page.screenshot({ path: `${out}landscape-setup.png` });
  await page.tap(GO);
  await page.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 15000 });
  await page.evaluate(() => window.__game.ui.callout('TRIPLE BOOST!', 'big', 3000));
  await page.waitForTimeout(400);
  const callout = await page.evaluate(() => { const el = document.querySelector('#callout'); return { fs: parseFloat(getComputedStyle(el).fontSize), w: el.scrollWidth }; });
  if (callout.fs > 342 * 0.2 || callout.w > 750) errors.push(`landscape: TRIPLE BOOST! is too big (${callout.fs}px font, ${callout.w}px wide)`);
  await page.screenshot({ path: `${out}landscape-callout.png` });
  // the shortest phone on its side: Settings still fits, with nothing to scroll
  const se = await browser.newContext({ ...devices['iPhone SE landscape'] });
  const sp = await se.newPage();
  await sp.goto(`${base}?test`);
  await sp.waitForSelector('#title:not(.hidden)');
  await titleFits(sp, 'iPhone SE');
  await sp.screenshot({ path: `${out}landscape-se-title.png` });
  await sp.tap('#title [data-action="settings"]');
  await sp.waitForTimeout(250);
  const over = await sp.evaluate(() => { const p = document.querySelector('#settings .panel'); return p.scrollHeight - p.clientHeight; });
  if (over > 2) errors.push(`landscape: Settings scrolls ${over}px on an iPhone SE on its side`);
  // ...and so do all four levels, clear of the Kart chip
  await sp.keyboard.press('Escape');
  await sp.waitForTimeout(250);
  await openSetupTracks(sp, 'race', true);
  await sp.tap('#setup [data-choice="all"]');
  await sp.tap(NEXT);
  await sp.waitForTimeout(250);
  const cupsOver = await sp.evaluate(() => { const p = document.querySelector('#setup .panel'); return p.scrollHeight - p.clientHeight; });
  if (cupsOver > 2) errors.push(`landscape: the cups scroll ${cupsOver}px on an iPhone SE on its side`);
  await sp.screenshot({ path: `${out}landscape-se-cups.png` });
  await sp.tap(NEXT);
  await sp.waitForTimeout(250);
  const levels = await sp.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    const p = document.querySelector('#setup .panel');
    const chip = box('#setup .setup-garage');
    const play = box('#setup [data-step="difficulty"] [data-action="go"]');
    const cards = [...document.querySelectorAll('[data-difficulty]')].map((c) => c.getBoundingClientRect());
    return { n: cards.length, over: p.scrollHeight - p.clientHeight, clash: cards.some((c) => c.bottom > play.top || (c.right > chip.left && c.top < chip.bottom)) };
  });
  if (levels.n !== 4 || levels.over > 2 || levels.clash) errors.push(`landscape: the levels do not fit an iPhone SE on its side ${JSON.stringify(levels)}`);
  await browser.close();
}

/**
 * Async challenge end to end: one player creates a challenge and sets a time
 * (3 laps), a second (another browser context, on a phone) opens the link,
 * races the leader's whole-run ghost, and the board ranks them by total. The API is
 * scripts/dev-api.ts (the real handler and replay verifier, in-memory db).
 */
async function challenge() {
  const port = 8788;
  // one process (not npx → tsx → node) so kill() really stops it
  const api = spawn(process.execPath, ['--import', 'tsx', 'scripts/dev-api.ts', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let apiLog = '';
  api.stdout.on('data', (d) => { apiLog += String(d); });
  await new Promise((resolve, reject) => {
    api.stdout.on('data', (d) => { if (String(d).includes('challenge API on')) resolve(); });
    api.on('exit', () => reject(new Error('dev-api exited')));
  });
  const fail = (msg) => errors.push(`challenge: ${msg}`);
  const browser = await chromium.launch({ args: GL_ARGS });
  const open = async (who, options, query) => {
    const ctx = await browser.newContext(options);
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`challenge ${who}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`challenge ${who}: ${e.message}`));
    await page.route(/\/api\/(challenges|creator|scores)/, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const key = req.headers()['x-creator-key'];
      const res = await fetch(`http://localhost:${port}${url.pathname}${url.search}`, {
        method: req.method(),
        headers: { 'content-type': 'application/json', ...(key ? { 'x-creator-key': key } : {}) },
        body: req.method() === 'GET' ? undefined : req.postData(),
      });
      await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
    });
    await page.goto(`${base}?test&${query}`);
    await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
    return page;
  };
  const finishTry = async (page, who) => {
    await page.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 15000 });
    const laps = await page.evaluate(() => window.__game.race.config.laps);
    if (laps !== 3) fail(`${who}: a try has ${laps} laps, expected 3`);
    await page.waitForSelector('#results:not(.hidden)', { timeout: 240000 });
    await page.waitForFunction(() => /Saved|went wrong|reproduce|not/.test(document.querySelector('#submit-status').textContent), null, { timeout: 20000 });
    const status = await page.textContent('#submit-status');
    console.log(`challenge ${who}:`, status, await page.textContent('#results-total'));
    if (!/^Saved/.test(status)) fail(`${who}: attempt not saved: "${status}"`);
    return page.evaluate(() => window.__game.lastResult.totalMs);
  };

  // Ada creates a challenge on a desktop and sets the first time (bot uses boost boxes).
  // Ada is also the creator device (scripts/dev-api.ts's key): that run becomes the creator's ghost.
  const ada = await open('ada', { viewport: { width: 1280, height: 720 } }, 'bot&creator=dev-creator-key-0000');
  if (new URL(ada.url()).searchParams.has('creator')) fail('the ?creator= key stays in the address bar');
  await openChallenges(ada);
  await ada.waitForSelector('#challenge:not(.hidden)');
  await axeScan(ada, 'challenge home');
  await ada.click('[data-action="ch-create"]');
  if (!/name/.test(await ada.textContent('#ch-status'))) fail('creating without a name did not ask for one');
  await ada.fill('#ch-name', 'Ada');
  await ada.click('[data-action="ch-create"]');
  await ada.waitForSelector('#challenge [data-view="lobby"]:not(.hidden)', { timeout: 10000 });
  const code = (await ada.textContent('#challenge-title')).replace('Challenge ', '').trim();
  if (!/^[A-Z]{4}$/.test(code)) fail(`no code in the lobby title: "${code}"`);
  await axeScan(ada, 'challenge lobby');
  await ada.screenshot({ path: `${out}challenge-lobby.png` });
  await ada.click('[data-action="ch-race"]');
  const adaLap = await finishTry(ada, 'ada');
  if (!(await ada.isVisible('#results-share'))) fail('no Share button on the results');
  if ((await ada.textContent('#results-again')) !== 'Try again') fail(`again button says "${await ada.textContent('#results-again')}"`);
  await axeScan(ada, 'challenge results');

  // Bo opens the link on a phone and races Ada's ghost (bot=0: no boost boxes, a different time)
  const bo = await open('bo', { ...devices['iPhone 13 landscape'] }, `bot=0&c=${code.toLowerCase()}`);
  await bo.waitForSelector('#challenge [data-view="lobby"]:not(.hidden)', { timeout: 10000 });
  if (new URL(bo.url()).searchParams.has('c')) fail('the ?c= code stays in the address bar');
  const lobby = await bo.textContent('#ch-board');
  if (!lobby.includes('Ada')) fail(`Bo's lobby board doesn't show Ada: "${lobby}"`);
  await bo.fill('#ch-name', 'Bo');
  await bo.tap('[data-action="ch-race"]');
  await bo.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 15000 });
  await bo.waitForTimeout(2000);
  const ghost = await bo.evaluate(() => ({ total: window.__game.challenge.ghost?.lapMs, laps: window.__game.challenge.ghost?.laps?.length, shown: window.__game.ghostModel.root.visible }));
  if (ghost.total !== adaLap || ghost.laps !== 3 || !ghost.shown) fail(`Bo is not racing Ada's whole-run ghost: ${JSON.stringify(ghost)}`);
  // after lap 1 the HUD shows the split against Ada's run
  await bo.waitForFunction(() => window.__game.race?.lap >= 2, null, { timeout: 90000 });
  const splitText = await bo.textContent('#hud-split');
  if (!/^[+−]\d+\.\d\d$/.test(splitText ?? '') || !(await bo.isVisible('#hud-split'))) fail(`no split against Ada's run after lap 1: "${splitText}"`);
  await bo.screenshot({ path: `${out}challenge-ghost.png` });
  const boLap = await finishTry(bo, 'bo');
  await bo.screenshot({ path: `${out}challenge-results.png` });
  // Bo is done: close it so its WebGL page stops competing for CPU (CI renders in software)
  await bo.context().close();

  // Cy (another phone) races the creator, then challenges them: a new challenge with Cy's run, and a ping
  for (let i = 0; i < 40 && !apiLog.includes('POST /api/creator/ghost 201'); i++) await new Promise((r) => setTimeout(r, 250));
  if (!apiLog.includes('POST /api/creator/ghost 201')) fail("the creator device's run was not uploaded");
  const cy = await open('cy', { ...devices['Pixel 7'] }, 'bot=0');
  await openChallenges(cy);
  await cy.waitForSelector('#challenge:not(.hidden)');
  await cy.fill('#ch-name', 'Cy');
  await cy.tap('[data-action="cr-race"]');
  await cy.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 30000 }).catch(async (e) => {
    const state = await cy.evaluate(() => ({ phase: window.__game.race?.phase, screen: document.querySelector('.screen:not(.hidden)')?.id }));
    throw new Error(`Cy's creator race never started: ${JSON.stringify(state)} (${e.message})`);
  });
  await cy.waitForTimeout(2000);
  const crGhost = await cy.evaluate(() => ({ lap: window.__game.creator.ghost?.lapMs, laps: window.__game.race.config.laps, shown: window.__game.ghostModel.root.visible }));
  if (crGhost.lap !== adaLap || crGhost.laps !== 3 || !crGhost.shown) fail(`Cy is not racing the creator's ghost: ${JSON.stringify(crGhost)}`);
  await cy.waitForSelector('#results-creator:not(.hidden)', { timeout: 240000 });
  console.log('creator cy:', await cy.textContent('#submit-status'));
  await axeScan(cy, 'creator results');
  await cy.screenshot({ path: `${out}creator-results.png` });
  if (!/Challenge Bilal/.test(await cy.textContent('#results-creator'))) fail('no Challenge Bilal button');
  await cy.tap('#results-creator');
  await cy.waitForSelector('#challenge [data-view="lobby"]:not(.hidden)', { timeout: 15000 });
  const crStatus = await cy.textContent('#ch-status');
  const crBoard = await cy.textContent('#ch-board');
  console.log('creator challenge:', crStatus);
  if (!/has been sent/.test(crStatus)) fail(`challenge the creator: "${crStatus}"`);
  if (!crBoard.includes('Cy (you)') || !crBoard.includes('×1')) fail(`Cy's run is not try 1 on the new challenge: "${crBoard}"`);
  if (!/PING .*Cy.* challenged you on Meadow Loop/.test(apiLog)) fail('no Discord ping was sent');
  // ...with a live link, and Cy waits in that live room for the owner
  const liveCode = /\?r=([A-Z]{4})/.exec(apiLog)?.[1];
  if (!liveCode) fail('the ping has no live race link');
  await cy.waitForSelector('#live [data-view="lobby"]:not(.hidden)', { timeout: 15000 });
  await cy.waitForFunction(() => /Waiting for Bilal/.test(document.querySelector('#live-status').textContent), null, { timeout: 10000 })
    .catch(async () => fail(`Cy is not waiting live for the creator: "${await cy.textContent('#live-status')}"`));
  if ((await cy.textContent('#live-meta .live-code')) !== liveCode) fail('Cy waits in a different room from the ping link');
  await cy.tap('#live [data-action="close"]');
  await cy.waitForSelector('#live', { state: 'hidden' });
  await cy.screenshot({ path: `${out}creator-challenge.png` });

  // Back on Ada's desktop: My challenges → the board, fastest first
  await ada.click('#results [data-action="menu"]');
  await openChallenges(ada);
  await ada.click(`#ch-mine .ch-item`);
  await ada.waitForFunction(() => document.querySelectorAll('#ch-board li').length === 2, null, { timeout: 10000 }).catch(() => {});
  const rows = await ada.$$eval('#ch-board li', (li) => li.map((l) => l.querySelector('.n')?.textContent));
  const expected = adaLap <= boLap ? ['Ada (you)', 'Bo'] : ['Bo', 'Ada (you)'];
  console.log('challenge board', { adaLap, boLap, rows });
  if (JSON.stringify(rows) !== JSON.stringify(expected)) fail(`board order ${JSON.stringify(rows)}, expected ${JSON.stringify(expected)}`);
  if ((await ada.textContent('#challenge [data-action="ch-race"]')) !== 'Race again') fail('lobby race button is not Race again after a try');

  // Time Trial: the board offers the next time up (dev-api seeds "Rival bot"), and its ghost drives with a name tag
  const dee = await open('dee', { ...devices['iPhone 13'] }, '');
  await openSetupTracks(dee, 'timetrial', true);
  await dee.tap('#setup .setup-tracks .track-card.current');
  await dee.tap(NEXT);
  await dee.waitForSelector('#setup .ghost-pick[aria-pressed="true"]', { timeout: 10000 }).catch(() => fail('Time Trial board did not pick a ghost to race'));
  if (!/Rival bot/.test(await dee.textContent('#lb-ghost-note'))) fail(`ghost note: "${await dee.textContent('#lb-ghost-note')}"`);
  await axeScan(dee, 'setup: time trial with ghosts');
  // tapping the ghost picked for you keeps it; tapping your own pick again means none
  const ghostPicked = () => dee.getAttribute('#lb-list .ghost-pick', 'aria-pressed');
  await dee.tap('#lb-list .ghost-pick');
  if ((await ghostPicked()) !== 'true') fail('tapping the preselected ghost turned it off');
  await dee.tap('#lb-list .ghost-pick');
  if ((await ghostPicked()) !== 'false') fail('tapping a picked ghost again did not turn it off');
  // ghosts off in Settings: picking one turns them back on
  await dee.evaluate(() => { window.__game.settings.ghost = false; });
  await dee.tap('#lb-list .ghost-pick');
  if (!(await dee.evaluate(() => window.__game.settings.ghost))) fail('picking a ghost left ghosts off in Settings');
  // a download that fails says so, and a tap tries again
  await dee.tap('#lb-list .ghost-pick');
  await dee.route('**/api/scores?run=*', (r) => r.fulfill({ json: {} }));
  await dee.tap('#lb-list .ghost-pick');
  await dee.waitForFunction(() => /Couldn't load/.test(document.querySelector('#lb-ghost-note').textContent), null, { timeout: 10000 }).catch(() => fail('a failed ghost download says nothing'));
  await dee.unroute('**/api/scores?run=*');
  await dee.tap('#lb-list .ghost-pick');
  await dee.waitForFunction(() => window.__game.board.rung?.lap, null, { timeout: 10000 }).catch(() => fail('a failed ghost did not load on a second tap'));
  await dee.screenshot({ path: `${out}tt-board.png` });
  await dee.tap(GO);
  await dee.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 15000 });
  await dee.waitForTimeout(2500);
  const boardGhost = await dee.evaluate(() => ({ shown: window.__game.boardGhost.model.root.visible, tag: document.querySelector('#ghost-tag').textContent }));
  if (!boardGhost.shown || boardGhost.tag !== 'Rival bot') fail(`board ghost not raced: ${JSON.stringify(boardGhost)}`);
  await dee.screenshot({ path: `${out}tt-board-ghost.png` });
  console.log('board ghost', boardGhost);
  // a friend's ghost saved from an online race shows under the board and can be raced
  await dee.evaluate(() => {
    const g = window.__game;
    localStorage.setItem(`kart-racer:ghostruns:${g.world.def.id}:${g.world.ruleset}`, JSON.stringify([{ name: 'Friend', lap: g.board.rung.lap, at: Date.now() }]));
    g.toTitle();
  });
  await openSetupTracks(dee, 'timetrial', true);
  await dee.tap('#setup .setup-tracks .track-card.current');
  await dee.tap(NEXT);
  await dee.waitForSelector('#lb-saved .ghost-pick', { timeout: 10000 }).catch(() => fail('saved ghosts not listed in Time Trial'));
  await axeScan(dee, 'setup: time trial with saved ghosts');
  await dee.tap('#lb-saved .ghost-pick');
  await dee.tap(GO);
  await dee.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 15000 });
  await dee.waitForTimeout(2500);
  const savedTag = await dee.textContent('#ghost-tag');
  if (savedTag !== 'Friend') fail(`saved ghost not raced: tag "${savedTag}"`);
  await browser.close();
  api.kill();
}

/**
 * Live race end to end: the real Cloudflare worker under `wrangler dev`
 * (party/), a desktop creates a room, a phone joins by its ?r= link, both
 * press Ready and start together. Short run: the phone drops out mid-race
 * and the AI takes over its kart. FULL=1: both finish 3 laps and each phone
 * checks the other's replay.
 */
/** The live race server (party/) under wrangler dev on :8790, where the game looks for it on localhost. */
async function startLiveServer() {
  const wrangler = spawn(new URL('../party/node_modules/.bin/wrangler', import.meta.url).pathname, ['dev', '--port', '8790', '--ip', '127.0.0.1'], {
    cwd: new URL('../party/', import.meta.url).pathname,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('wrangler dev did not start')), 60000);
    const seen = (d) => { if (String(d).includes('Ready on')) { clearTimeout(t); resolve(); } };
    wrangler.stdout.on('data', seen);
    wrangler.stderr.on('data', seen);
    wrangler.on('exit', () => reject(new Error('wrangler dev exited (run npm ci in party/)')));
  });
  return wrangler;
}

async function liveRace() {
  const fail = (msg) => errors.push(`live: ${msg}`);
  const invites = [];
  const browser = await chromium.launch({ args: GL_ARGS });
  const open = async (who, options, query) => {
    const ctx = await browser.newContext(options);
    const page = await ctx.newPage();
    // each racer has a name (joining by link uses the saved one)
    await page.addInitScript((n) => {
      const k = 'kart-racer:settings';
      const saved = JSON.parse(localStorage.getItem(k) ?? '{}');
      if (!saved.name) localStorage.setItem(k, JSON.stringify({ ...saved, name: n }));
    }, who[0].toUpperCase() + who.slice(1));
    // Cy tries codes that aren't challenges: the browser logs those 404s
    page.on('console', (m) => { if (m.type() === 'error' && !(who === 'cy' && /status of 404/.test(m.text()))) errors.push(`live ${who}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`live ${who}: ${e.message}`));
    // the creator API (unit tested in tests/creator.test.ts) as a stub: name, and invites recorded
    await page.route(/\/api\/creator/, async (route) => {
      const req = route.request();
      if (req.method() === 'POST') invites.push(JSON.parse(req.postData() ?? '{}'));
      const body = req.method() === 'POST' ? { ping: 'sent', creatorName: 'Bilal' } : { name: 'Bilal', trackId: 'x', ruleset: null, lapMs: null, ghost: null, creator: false };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    // no scores server here (the challenge part checks the real one): the game falls back to this device's board
    await page.route(/\/api\/scores/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"configured":false}' }));
    await page.goto(`${base}?test&${query}`);
    await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
    return { page, ctx };
  };
  try {
    const { page: ada } = await open('ada', { viewport: { width: 1280, height: 720 } }, 'bot');
    await ada.click('#title [data-action="live-open"]');
    await ada.waitForSelector('#live:not(.hidden)');
    await axeScan(ada, 'live home');
    await ada.fill('#live-name', 'Ada');
    await ada.click('[data-action="live-go"]');
    await ada.waitForSelector('#live [data-view="lobby"]:not(.hidden)', { timeout: 15000 });
    const code = (await ada.textContent('#live-meta .live-code')).trim();
    if (!/^[A-Z]{4}$/.test(code)) fail(`no room code in the lobby: "${code}"`);
    await axeScan(ada, 'live lobby');
    if (await ada.isVisible('#live-invite-creator')) fail('the Invite creator button is back');

    // Play Bilal on the online home: a new room, and one ping with its code
    {
      const { page: ed, ctx: edCtx } = await open('ed', { ...devices['iPhone 13'] }, '');
      await ed.tap('#title [data-action="live-open"]');
      await ed.tap('#live [data-live-mode="creator"]');
      await ed.waitForTimeout(300);
      await ed.screenshot({ path: `${out}play-bilal.png` });
      const covered = await ed.evaluate(() => document.querySelector('[data-live-mode="creator"]').getBoundingClientRect().bottom - document.querySelector('#live .live-home-buttons').getBoundingClientRect().top);
      if (covered > 0) fail(`the Play Bilal card is ${Math.round(covered)}px under the buttons on a phone`);
      if (invites.length) fail('picking the Play Bilal card already pinged');
      await ed.tap('#live-go');
      await ed.waitForFunction(() => /Bilal got a ping/.test(document.querySelector('#live-status').textContent), null, { timeout: 15000 })
        .catch(async () => fail(`Play Bilal: "${await ed.textContent('#live-status')}"`));
      const room = (await ed.textContent('#live-meta .live-code')).trim();
      if (invites.length !== 1 || invites[0].liveCode !== room || invites[0].name !== 'Ed') fail(`Play Bilal sent ${JSON.stringify(invites.map((i) => [i.liveCode, i.name]))} from room ${room}`);
      if (!/Waiting for Bilal/.test(await ed.textContent('#live-players .open'))) fail(`Play Bilal: the empty seat says "${await ed.textContent('#live-players .open')}"`);
      if (await ed.isDisabled('#live-ready')) fail('Play Bilal: Ready is off, but the track comes picked');
      await ed.screenshot({ path: `${out}play-bilal-lobby.png` });
      await edCtx.close();
    }

    // a live code typed in the Challenge dialog's code box still joins the race
    {
      const { page: cy, ctx: cyCtx } = await open('cy', { viewport: { width: 1280, height: 720 } }, '');
      // no challenge has these codes (the challenge part of this test checks the real API)
      await cy.route(/\/api\/challenges/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"No challenge"}' }));
      await openChallenges(cy);
      await cy.fill('#ch-code', code);
      await cy.click('#ch-join button[type="submit"]');
      await cy.waitForSelector('#live [data-view="lobby"]:not(.hidden)', { timeout: 15000 }).catch(() => fail('a live code in the Challenge box did not join the race'));
      await cy.click('#live [data-action="close"]');
      // and a code that is neither says so in the box it was typed in
      await openChallenges(cy);
      await cy.fill('#ch-code', 'ZZZZ');
      await cy.click('#ch-join button[type="submit"]');
      await cy.waitForFunction(() => /No challenge or online race/.test(document.querySelector('#ch-status').textContent), null, { timeout: 15000 })
        .catch(async () => fail(`unknown code: "${await cy.textContent('#ch-status')}"`));
      await cyCtx.close();
      await ada.waitForFunction(() => document.querySelectorAll('#live-players li .kart-dot').length === 1, null, { timeout: 10000 }).catch(() => {});
    }

    const { page: bo, ctx: boCtx } = await open('bo', { ...devices['iPhone 13 landscape'] }, `bot=0&r=${code}`);
    await bo.waitForSelector('#live [data-view="lobby"]:not(.hidden)', { timeout: 15000 });
    if (new URL(bo.url()).searchParams.has('r')) fail('the ?r= code stays in the address bar');
    await ada.waitForFunction(() => document.querySelectorAll('#live-players li .kart-dot').length === 2 && !document.querySelector('#live-players').textContent.includes('Waiting'), null, { timeout: 10000 });
    // a third racer: rooms take up to 4
    const { page: di } = await open('di', { viewport: { width: 1280, height: 720 } }, `bot&r=${code}`);
    await di.waitForSelector('#live [data-view="lobby"]:not(.hidden)', { timeout: 15000 });
    await ada.waitForFunction(() => document.querySelectorAll('#live-players li .kart-dot').length === 3, null, { timeout: 10000 })
      .catch(() => fail('a third racer did not get a seat'));
    await ada.screenshot({ path: `${out}live-lobby.png` });
    // the home screen has no track picker: the room is where it's picked
    if (await ada.$('#live [data-view="home"] .track-picker')) fail('the live home still has a track picker');
    // the lobby has no track picker: the track row opens its own screen
    if (await ada.$('#live [data-view="lobby"] .track-picker')) fail('the live lobby still shows the track picker');
    // race 1 is the creator's pick: nobody can ready before it, the others see who is picking
    if (await ada.isDisabled('#live-track')) fail('Ada (the creator) cannot pick the track');
    if (!(await bo.isDisabled('#live-track'))) fail('Bo can pick, but it is Ada\'s pick');
    if (!/Ada is picking/.test(await bo.textContent('#live-pick-note'))) fail(`Bo's lobby: "${await bo.textContent('#live-pick-note')}"`);
    if (!(await ada.isDisabled('#live-ready')) || !(await bo.isDisabled('#live-ready'))) fail('Ready works before a track is picked');

    // Bo and Di practise on Alpine Pass while Ada picks: they see each other
    for (const p of [bo, di]) {
      await p.click('#live [data-action="live-practice"]');
      await p.waitForSelector('#live [data-view="practice"]:not(.hidden)');
    }
    await axeScan(di, 'live practice maps');
    for (const p of [bo, di]) await p.click('#live .live-practice-maps [data-practice-map="alpine-pass"]');
    await Promise.all([bo, di].map((p) => p.waitForFunction(() => window.__game.gameMode === 'practice' && window.__game.world.def.id === 'alpine-pass', null, { timeout: 10000 })))
      .catch(() => fail('practice on Alpine Pass did not start'));
    if (!(await bo.isVisible('#live-mini'))) fail('no lobby panel while practising');
    await bo.waitForFunction(() => window.__game.liveGlue.practice?.rivals.some((r) => window.__game.models[r.racer.index].root.visible), null, { timeout: 10000 })
      .catch(() => fail('Bo does not see Di practising on the same map'));
    await bo.screenshot({ path: `${out}live-practice-phone.png` });

    // Ada's track screen: Grand Prix hides the tracks; then a single race on another track
    await ada.click('#live-track');
    await ada.waitForSelector('#live [data-view="track"]:not(.hidden)', { timeout: 5000 }).catch(() => fail('the track row did not open the track screen'));
    await ada.click('#live .live-kind [data-live-kind="gp"]');
    await ada.waitForFunction(() => document.querySelector('#live .live-next-wrap').classList.contains('hidden'), null, { timeout: 10000 })
      .catch(() => fail('the track cards show for a Grand Prix'));
    await axeScan(ada, 'live track screen');
    await ada.click('#live .live-kind [data-live-kind="single"]');
    // this room races at Easy speed: every phone hears it with the track
    await ada.click('#live .live-speed [data-live-speed="easy"]');
    await bo.waitForFunction(() => window.__game.live.view?.speed === 'easy', null, { timeout: 10000 })
      .catch(() => fail('Easy did not reach the room'));
    const other = await ada.evaluate(() => window.__game.tracks.map((t) => t.id).find((id) => id !== window.__game.world.def.id));
    await ada.click(`.live-next-tracks [data-next-track="${other}"]`);
    await Promise.all([ada, bo, di].map((p) => p.waitForFunction((id) => window.__game.live.view?.trackId === id && window.__game.live.view.picked, other, { timeout: 10000 })))
      .catch(() => fail('the pick did not reach every phone'));
    if (await ada.$('#live [data-view="lobby"].hidden')) fail('picking a track did not go back to the lobby');
    if ((await ada.evaluate(() => window.__game.world.def.id)) !== other) fail('Ada\'s lobby does not show the picked track');
    if ((await bo.evaluate(() => window.__game.world.def.id)) !== 'alpine-pass') fail('the pick pulled Bo out of practice');
    if (!/Easy/.test(await ada.textContent('#live-track-sub'))) fail(`the lobby's next race doesn't say Easy: "${await ada.textContent('#live-track-sub')}"`);
    await axeScan(ada, 'live lobby with players');

    // Ada readies, then waits in the Garage and changes colour: the room hears it
    await ada.screenshot({ path: `${out}live-lobby-picked.png` });
    await ada.click('#live-ready');
    await ada.click('#live [data-action="garage"]');
    await ada.waitForSelector('#garage:not(.hidden)');
    const newColor = await ada.evaluate(() => (window.__game.settings.kartColor + 3) % 10);
    await ada.click(`#garage .kart-picker .swatch >> nth=${newColor}`);
    await bo.waitForFunction((c) => window.__game.live.view?.slots[0]?.color === c, newColor, { timeout: 10000 })
      .catch(() => fail('a colour change in the Garage did not reach the room'));
    // and her livery and number: Bo's phone draws them on her kart
    await ada.click('#garage .livery-picker [data-livery="flames"]');
    await ada.fill('#garage #kart-number', '7');
    await bo.waitForFunction(() => { const l = window.__game.live.view?.slots[0]?.look; return l?.livery === 'flames' && l.number === 7; }, null, { timeout: 10000 })
      .catch(() => fail('a livery and number change in the Garage did not reach the room'));
    // the others ready from the practice panel: the banner counts down, then everyone is pulled to the grid
    await bo.tap('#live-mini-ready');
    await di.click('#live-mini-ready');
    await Promise.all([ada, bo].map((p) => p.waitForSelector('#live-banner:not(.hidden)', { timeout: 5000 })))
      .catch(() => fail('no "Race starting" banner'));
    await bo.screenshot({ path: `${out}live-banner-phone.png` });
    await Promise.all([ada, bo, di].map((p) => p.waitForFunction(() => window.__game.race?.phase === 'racing', null, { timeout: 20000 })));
    if (await ada.isVisible('#garage')) fail('the start did not pull Ada out of the Garage');
    if ((await bo.evaluate(() => [window.__game.gameMode, window.__game.world.def.id].join())) !== `live,${other}`) fail('the start did not pull Bo from practice to the race');
    // both said GO at (nearly) the same moment: compare the wall-clock time of GO on each
    const goAt = (p) => p.evaluate(() => Date.now() - window.__game.sim.sinceGo * 1000);
    const [ga, gb, gd] = await Promise.all([goAt(ada), goAt(bo), goAt(di)]);
    console.log('live GO skew ms', Math.round(ga - gb), Math.round(ga - gd));
    if (Math.max(Math.abs(ga - gb), Math.abs(ga - gd)) > 250) fail(`the phones started ${Math.round(ga - gb)} / ${Math.round(ga - gd)} ms apart`);
    const setup = await ada.evaluate(() => ({ karts: window.__game.racers.length, laps: window.__game.race.config.laps, remote: window.__game.racers.slice(1).every((r) => r.spec.remote) }));
    if (setup.karts !== 3 || setup.laps !== 3 || !setup.remote) fail(`race setup ${JSON.stringify(setup)}`);
    // every seat races at Easy speed
    const easy = await Promise.all([ada, bo, di].map((p) => p.evaluate(() => window.__game.sim.opts.easy === true)));
    if (!easy.every(Boolean)) fail(`not every phone races on Easy: ${JSON.stringify(easy)}`);
    // every phone puts every kart on its own grid spot
    const grids = await Promise.all([ada, bo, di].map((p) => p.evaluate(() => window.__game.racers.map((r) => r.spec.gridSlot).sort().join())));
    if (grids.some((g) => g !== '0,1,2')) fail(`grid slots ${JSON.stringify(grids)}`);
    // each rival drives the colour they picked (Ada's new one too)
    const colors = await Promise.all([ada, bo].map((p) => p.evaluate(() => window.__game.racers.slice(0, 2).map((r) => r.spec.color))));
    if (colors[0][1] !== colors[1][0] || colors[1][1] !== colors[0][0]) fail(`rival colours don't match their picks: ${JSON.stringify(colors)}`);
    // Bo sees Ada's livery and number on her kart; Ada's own plain-looking rivals stay plain
    const adaOnBo = await bo.evaluate(() => { const g = window.__game; const r = g.racers.find((x) => x.spec.name === 'Ada'); return r && g.models[r.index].look; });
    if (adaOnBo?.livery !== 'flames' || adaOnBo?.number !== 7) fail(`Bo sees Ada's kart as ${JSON.stringify(adaOnBo)}`);
    // Ada sees Bo drift and boost (sparks, tyre lines and flames are drawn from these)
    const seenFx = await ada.evaluate(() => new Promise((done) => {
      const fx = { drift: false, boost: false };
      const end = Date.now() + 8000;
      const look = () => {
        const k = window.__game.racers[1].kart;
        if (k.driftDir !== 0) fx.drift = true;
        if (k.boostPower > 0.1) fx.boost = true;
        if (Date.now() > end || (fx.drift && fx.boost)) done(fx);
        else requestAnimationFrame(look);
      };
      look();
    }));
    console.log('live rival effects seen', JSON.stringify(seenFx));
    if (!seenFx.drift) fail('Ada never saw Bo drift');
    if (!seenFx.boost) fail('Ada never saw Bo boost');
    // Ada sees Bo's kart about where Bo's phone has it (drawn a quarter second behind)
    const [seen, real] = await Promise.all([
      ada.evaluate(() => { const k = window.__game.racers[1].kart; return { x: k.x, z: k.z }; }),
      bo.evaluate(() => { const k = window.__game.kart; return { x: k.x, z: k.z, v: Math.hypot(k.vx, k.vz) }; }),
    ]);
    const off = Math.hypot(seen.x - real.x, seen.z - real.z);
    console.log('live rival offset m', off.toFixed(1), 'at', real.v.toFixed(1), 'm/s');
    if (off > 25) fail(`Ada sees Bo ${off.toFixed(1)} m from where Bo is`);
    const tags = await ada.$$eval('.rival-tag', (t) => t.map((x) => x.textContent));
    if (tags.filter((t) => t.trim()).length !== 2) fail(`name tags over the rivals: ${JSON.stringify(tags)}`);
    await ada.screenshot({ path: `${out}live-racing.png` });
    // looking back at Bo: the name tag is over Bo's kart
    await ada.keyboard.down('KeyA');
    await ada.waitForTimeout(400);
    await ada.screenshot({ path: `${out}live-look-back.png` });
    await ada.keyboard.up('KeyA');
    await bo.screenshot({ path: `${out}live-racing-phone.png` });

    if (process.env.FULL === '1') {
      // Bo opens the pause menu for a few seconds (a live race goes on, the kart coasts):
      // Ada and Di finish well ahead and watch Bo come home
      await bo.evaluate(() => window.__game.setPaused(true));
      await bo.waitForTimeout(6000);
      await bo.evaluate(() => window.__game.setPaused(false));
      // whoever is still racing when someone finishes gets the finish alert;
      // whoever finishes first watches the others, the results in a corner
      await Promise.all([ada, bo, di].map((p) => p.evaluate(() => {
        const el = document.querySelector('#finish-gap');
        new MutationObserver(() => { if (!el.classList.contains('hidden')) window.__sawGap = el.textContent; }).observe(el, { attributes: true, childList: true });
        const res = document.querySelector('#results');
        new MutationObserver(() => { if (res.classList.contains('mini')) window.__watched = document.querySelector('#spectate-name').textContent; }).observe(res, { attributes: true });
      })));
      for (const [p, who] of [[ada, 'ada'], [bo, 'bo'], [di, 'di']]) {
        await p.waitForSelector('#results:not(.hidden)', { timeout: 240000 });
        // each sees the other cross the line, whoever finished first (a rival who is still there must not count as dropped out)
        const seen = await p.waitForFunction(() => window.__game.racers[1].finishTime !== null, null, { timeout: 20000 }).then(() => true, () => false);
        const gone = await p.evaluate(() => window.__game.liveGlue.race?.rivals.some((r) => r.out));
        if (!seen || gone) fail(`${who}: never saw the rival finish (out: ${gone})`);
        await p.waitForFunction(() => /checked|didn't/.test(document.querySelector('#submit-status').textContent), null, { timeout: 60000 }).catch(() => {});
        const note = await p.textContent('#submit-status');
        console.log(`live ${who}:`, note, await p.$$eval('#results-standings li', (l) => l.map((x) => x.textContent)));
        if ((note.match(/checked ✓/g) ?? []).length !== 2) fail(`${who}: rival times not checked: "${note}"`);
        await p.screenshot({ path: `${out}live-results-${who}.png` });
      }
      await axeScan(ada, 'live results');
      const gaps = await Promise.all([ada, bo, di].map((p) => p.evaluate(() => window.__sawGap ?? null)));
      console.log('live finish alerts', gaps);
      const watched = await Promise.all([ada, bo, di].map((p) => p.evaluate(() => window.__watched ?? null)));
      console.log('live watched', watched);
      if (!watched.some((w) => /Watching Bo/.test(w ?? ''))) fail('nobody who finished early watched Bo');
      if (await ada.$('#results.mini')) fail('the results stay small after everyone is home');
      if (gaps.filter(Boolean).length < 2) fail(`finish alerts: ${JSON.stringify(gaps)}`);
      // each rival's checked replay became a saved ghost, and the record against them counts
      const kept = await ada.evaluate(() => ({
        ghosts: Object.keys(localStorage).filter((k) => k.startsWith('kart-racer:ghostruns:')).map((k) => JSON.parse(localStorage.getItem(k)).length),
        h2h: JSON.parse(localStorage.getItem('kart-racer:h2h') ?? '{}'),
      }));
      console.log('live kept', JSON.stringify(kept));
      // (an Easy race keeps no ghosts: Time Trial runs at normal speed)
      if (kept.ghosts.length !== 0 || Object.keys(kept.h2h).length !== 2) fail(`saved ghosts / head-to-head: ${JSON.stringify(kept)}`);
    } else {
      // Bo's phone drops out: after the grace time the kart stands still, fades out and is out of the race
      await boCtx.close();
      const boOut = () => ada.waitForFunction(() => window.__game.liveGlue.race.rivals[0].out, null, { timeout: 25000, polling: 50 });
      await boOut().catch(() => fail('a dropped rival is not out of the race'));
      const at = () => ada.evaluate(() => { const g = window.__game; const r = g.racers[1]; return { x: r.kart.x, z: r.kart.z, remote: !!r.spec.remote, ai: !!r.spec.ai, retired: r.retired }; });
      const first = await at();
      if (!first.remote || first.ai || !first.retired) fail(`rival after the drop: ${JSON.stringify(first)}`);
      await ada.waitForFunction(() => !window.__game.models[1].root.visible, null, { timeout: 15000 }).catch(() => fail('a dropped rival did not fade out'));
      const later = await at();
      if (Math.hypot(later.x - first.x, later.z - first.z) > 0.01) fail('a dropped rival kept moving');
      if (await ada.evaluate(() => window.__game.liveGlue.race.rivals[1].out)) fail('Di is out too, but still racing');
      // the results say DNF, and Bo isn't on the podium
      for (const [p, who] of [[ada, 'ada'], [di, 'di']]) {
        await p.waitForSelector('#results:not(.hidden)', { timeout: 240000 });
        await p.waitForFunction(() => [...document.querySelectorAll('#results-standings li')].at(-1).textContent === 'BoDNF', null, { timeout: 60000 })
          .catch(async () => fail(`${who}: results ${JSON.stringify(await p.$$eval('#results-standings li', (l) => l.map((x) => x.textContent)))}`));
        if (/Bo/.test(await p.textContent('#results-podium'))) fail(`${who}: Bo is on the podium`);
        await p.screenshot({ path: `${out}live-dnf-${who}.png` });
      }
      // and the room moves on without Bo
      await ada.waitForFunction(() => window.__game.live.view?.phase === 'done', null, { timeout: 20000 }).catch(() => fail('a dropped racer holds the room in the race'));
    }
  } finally {
    await browser.close();
  }
}

// Random starts a race on another track; Grand Prix walks every track in order with points.
async function randomAndGrandPrix() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const page = await browser.newPage({ ...devices['iPhone 13'] });
  page.on('pageerror', (e) => errors.push(`gp: ${e.message}`));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  const state = () => page.evaluate(() => ({ track: window.__game.world.def.id, screen: window.__game.screen }));
  const before = await state();
  await openSetupTracks(page, 'race', true);
  await page.tap('#setup [data-choice="random"]');
  await setupToPlay(page, true);
  const after = await state();
  if (after.screen !== 'race' || after.track === before.track) errors.push(`gp: Random did not race a new track ${JSON.stringify({ before, after })}`);
  await page.evaluate(() => window.__game.toTitle());
  // the cup step on an upright phone and an iPhone SE: every cup in view, one checked
  await openSetupTracks(page, 'race', true);
  await page.tap('#setup [data-choice="all"]');
  await page.tap(NEXT);
  await page.waitForSelector('#setup [data-step="cup"]:not(.hidden)');
  await axeScan(page, 'setup: cups');
  await page.screenshot({ path: `${out}cups.png` });
  for (const viewport of [{ width: 390, height: 664 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(200);
    const over = await page.evaluate(() => { const p = document.querySelector('#setup .panel'); return p.scrollHeight - p.clientHeight; });
    if (over > 2) errors.push(`gp: the cups scroll ${over}px at ${viewport.width}x${viewport.height}`);
    if (viewport.width === 320) await page.screenshot({ path: `${out}cups-se.png` });
  }
  await page.setViewportSize({ width: 390, height: 664 });
  await page.focus('#setup-cups [aria-checked="true"]');
  await page.keyboard.press('ArrowDown');
  const picked = await page.$$eval('#setup-cups [aria-checked="true"]', (r) => r.map((b) => b.dataset.cup));
  if (picked.join() !== 'coast') errors.push(`gp: ArrowDown on the cups picked ${picked}`);
  // Back walks difficulty, cup, track
  await page.tap(NEXT);
  await page.tap(BACK);
  if (await page.isHidden('#setup [data-step="cup"]')) errors.push('gp: Back from the difficulty did not return to the cups');
  await page.tap(BACK);
  if (await page.isHidden('#setup [data-step="track"]')) errors.push('gp: Back from the cups did not return to the tracks');
  await page.tap(BACK);
  // a Classic Cup race has a board under its points: the More pill leads there
  await startMode(page, 'race', { tap: true, kind: 'gp', cup: 'classic' });
  await page.evaluate(() => { const g = window.__game; g.screen = 'finished'; g.showRaceResults(); g.ui.offerBoard('ask'); });
  await pinnedButtons(page, 'classic cup');
  await page.tap('#results-more').catch(() => errors.push('gp: no More pill to tap'));
  await page.waitForTimeout(600);
  if (!(await page.evaluate(() => document.querySelector('#results .panel').scrollTop > 20))) errors.push('gp: More did not scroll the results');
  await page.evaluate(() => window.__game.toTitle());
  const saved = await page.evaluate(() => window.__game.settings.trackId);
  await startMode(page, 'race', { tap: true, kind: 'gp', cup: 'coast' });
  const tracks = await page.evaluate(() => window.__game.gp.trackIds);
  if (tracks[3] !== 'cup-shell-bay') errors.push(`gp: the Coast Cup races ${tracks}`);
  const seen = [];
  for (let i = 0; i < tracks.length; i++) {
    seen.push((await state()).track);
    // skip the driving: show this race's results as they stand
    await page.evaluate(() => { const g = window.__game; g.screen = 'finished'; g.resultsShown = true; [g.player, ...g.sim.racers.filter((r) => r !== g.player)].forEach((r, i) => { r.finishTime = 60 + i; r.race.lapTimes = [20000, 20000, 20000 + i * 900]; }); g.showRaceResults(); g.board.offerBoard(); });
    await pinnedButtons(page, 'gp');
    if (await page.isVisible('#results-lb li')) errors.push('gp: a cup track shows a board');
    if (await page.isHidden('#results-gp')) errors.push('gp: no Grand Prix standings on the results');
    if (i === tracks.length - 1) {
      // the podium rises and fades in (~1 s): scanning mid-fade reads as low contrast
      await page.waitForTimeout(1200);
      await axeScan(page, 'grand prix results');
      await page.screenshot({ path: `${out}cup-won.png` });
    }
    const label = await page.textContent('#results-again');
    const place = await page.evaluate(() => window.__game.gp.standings().findIndex((r) => r.key === 'you') + 1);
    if (label !== (i < tracks.length - 1 ? 'Next race' : place === 1 ? 'Next cup' : 'Try again')) errors.push(`gp: race ${i + 1} button reads ${label}`);
    if (i < tracks.length - 1) await page.tap('#results-again');
  }
  if (seen.join() !== tracks.join()) errors.push(`gp: tracks out of order ${seen.join()}`);
  const total = await page.evaluate(() => window.__game.gp.standings().reduce((a, r) => a + r.points, 0));
  if (total !== tracks.length * 58) errors.push(`gp: points total ${total}`);
  // you finished 1st in all four (yours is put first above): gold, kept, and Next cup opens the cups on the next one
  const trophy = await page.evaluate(() => [document.querySelector('#results-title').textContent, document.querySelector('#results-trophy').textContent, localStorage.getItem('kart-racer:trophies:v1')]);
  if (trophy[0] !== 'You won the Coast Cup!' || trophy[1] !== 'Gold trophy' || trophy[2] !== '{"coast:easy":"gold"}') errors.push(`gp: the cup's result reads ${JSON.stringify(trophy)}`);
  await page.tap('#results-again');
  await page.waitForSelector('#setup [data-step="cup"]:not(.hidden)', { timeout: 5000 }).catch(() => errors.push('gp: Next cup did not open the cups'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}cups-next.png` });
  const next = await page.evaluate(() => ({
    cup: document.querySelector('#setup-cups [aria-checked="true"]')?.dataset.cup,
    gold: document.querySelectorAll('#setup-cups [data-cup="coast"] [data-medal="gold"]').length,
    saved: window.__game.settings.trackId, world: window.__game.world.def.id,
  }));
  if (next.cup !== 'ember' || next.gold !== 1 || next.saved !== saved || next.world !== saved) errors.push(`gp: after the cup ${JSON.stringify(next)}, expected ember, one gold and ${saved}`);
  await page.tap('#setup [data-cup="coast"]');
  await page.tap(NEXT);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}cup-levels.png` });
  await axeScan(page, 'setup: cup difficulty');
  console.log('grand prix', { random: `${before.track} -> ${after.track}`, tracks: seen, total });
  await browser.close();
}

// Time Trial All tracks: every track in order, each track's time kept, one total, restart starts over.
async function allTracksTrial() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const fail = (msg) => errors.push(`all tracks: ${msg}`);
  page.on('pageerror', (e) => fail(e.message));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)');
  await openSetupTracks(page, 'timetrial');
  await page.click('#setup [data-choice="all"]');
  await page.click(NEXT);
  if (await page.isVisible('#setup .setup-tracks')) fail('the track picker shows for All tracks');
  await page.waitForFunction(() => /All tracks/.test(document.querySelector('#lb-source').textContent), null, { timeout: 10000 }).catch(() => fail('no All tracks board in setup'));
  await axeScan(page, 'setup: all tracks');
  await page.click(GO);
  const tracks = await page.evaluate(() => window.__game.tracks.map((t) => t.id));
  const seen = [];
  for (let i = 0; i < tracks.length; i++) {
    const st = await page.evaluate(() => ({ track: window.__game.world.def.id, mode: window.__game.gameMode, laps: window.__game.race.config.laps }));
    seen.push(st.track);
    if (st.mode !== 'timetrial') fail(`track ${i + 1} is a ${st.mode}`);
    // skip the driving: this track's results with a made-up time
    await page.evaluate(() => { const g = window.__game; g.screen = 'finished'; g.ui.showResults(90000, [30000, 30000, 30000], false, ''); g.board.showSeriesResults([30000, 30000, 30000], undefined); });
    if (await page.isHidden('#results-series')) fail('no All tracks panel on the results');
    const label = await page.textContent('#results-again');
    if (label !== (i === tracks.length - 1 ? 'New run' : 'Next track')) fail(`track ${i + 1} button reads ${label}`);
    if (i === 0) {
      // Restart from the pause menu starts the whole run again
      await page.click('#results-again');
      await page.evaluate(() => window.__game.setPaused(true));
      await page.click('#pause [data-action="restart"]');
      if ((await page.evaluate(() => window.__game.world.def.id)) !== tracks[0]) fail('Restart did not go back to the first track');
      await page.evaluate(() => { const g = window.__game; g.screen = 'finished'; g.ui.showResults(90000, [30000, 30000, 30000], false, ''); g.board.showSeriesResults([30000, 30000, 30000], undefined); });
    }
    if (i < tracks.length - 1) await page.click('#results-again');
  }
  const total = await page.textContent('#results-series-total');
  if (seen.join() !== tracks.join()) fail(`tracks out of order ${seen.join()}`);
  if (total !== `${Math.floor(tracks.length * 90 / 60)}:${String(tracks.length * 90 % 60).padStart(2, '0')}.000`) fail(`total reads ${total}`);
  await pinnedButtons(page, 'all tracks');
  await axeScan(page, 'all tracks results');
  console.log('all tracks', { tracks: seen, total });
  await browser.close();
}

// Someone beat your posted daily time: the title shows who, Race back opens the day's board and marks it seen.
async function rivalAlertRun() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const fail = (msg) => errors.push(`rival alert: ${msg}`);
  page.on('pageerror', (e) => fail(e.message));
  const row = (name, ms, id) => ({ id, name, totalMs: ms, bestLapMs: ms, createdAt: '2026-12-16T10:00:00Z', mode: 'tt' });
  await page.route('**/api/creator**', (route) => route.fulfill({ json: { ruleset: 'none', lapMs: null } }));
  await page.route('**/api/scores**', (route) => route.fulfill({ json: { configured: true, entries: [row('Cy', 27000, 1), row('Ada', 28412, 2), row('Me', 28900, 3)] } }));
  const today = new Date().toISOString().slice(0, 10);
  await page.goto(`${base}?test&daily=${today}`);
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)', { timeout: 20000 });
  const key = await page.evaluate(() => `${window.__game.world.def.id}:${window.__game.world.ruleset}`);
  await page.evaluate((k) => {
    localStorage.setItem(`kart-racer:posted:${k}`, JSON.stringify({ name: 'Me', totalMs: 28900 }));
    localStorage.setItem(`kart-racer:dailyahead:${k}`, JSON.stringify(['cy|27000']));
  }, key);
  await page.goto(`${base}?test`);
  await page.waitForSelector('#beaten:not(.hidden)', { timeout: 20000 }).catch(() => fail('no alert on the title'));
  const text = await page.textContent('#beaten-text');
  if (!/^Ada beat your 0:28\.900 on today's daily\. You're #3 now\.$/.test(text ?? '')) fail(`alert said "${text}"`);
  await axeScan(page, 'title: rival alert');
  await page.screenshot({ path: `${out}rival-alert.png` });
  await page.tap('#beaten [data-action="beaten-race"]');
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)', { timeout: 10000 }).catch(() => fail('Race back did not open the board'));
  const seen = await page.evaluate((k) => localStorage.getItem(`kart-racer:dailyahead:${k}`), key);
  if (!seen?.includes('ada|28412')) fail(`not marked seen: ${seen}`);
  await page.evaluate(() => window.__game.toTitle());
  await page.waitForTimeout(1500);
  if (await page.isVisible('#beaten')) fail('the alert came back after Race back');
  await browser.close();
}

// The daily track: the Daily tile → its board (day picker) → a 1-lap race → the share card,
// its run verified like the server does; then an archive day from a ?daily= link.
async function dailyTrackRun() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], permissions: ['clipboard-read', 'clipboard-write'] });
  // three days after launch, so the archive has days in it
  await ctx.addInitScript(() => {
    const shift = Date.parse('2026-12-19T12:00:00Z') - Date.now();
    const RealDate = Date;
    const now = () => RealDate.now() + shift;
    // eslint-disable-next-line no-global-assign
    Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } };
    Object.defineProperty(navigator, 'share', { value: undefined });
    // headless answers "denied"; a phone that was never asked says "default"
    Object.defineProperty(Notification, 'permission', { get: () => 'default' });
  });
  const page = await ctx.newPage();
  const fail = (msg) => errors.push(`daily: ${msg}`);
  page.on('pageerror', (e) => fail(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fail(m.text()); });
  await serveScores(page, 'daily');
  // push is set up on the server (the browser's own subscribe isn't tried: headless has no push service)
  await page.route('**/api/push', (route) => route.fulfill({ json: { configured: true, key: 'BPushKeyForTheTest' } }));
  await page.goto(`${base}?test&bot`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
  // the Daily card shows today's track outline
  await page.waitForSelector('#title-daily-map svg path', { timeout: 10000 }).catch(() => fail('no track map on the Daily card'));
  // the title's Daily card: straight to today's board
  await page.tap('#title [data-action="daily"]');
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)');
  const id = await page.evaluate(() => window.__game.world.def.id);
  if (id !== 'daily-2026-12-19') fail(`the Daily tile loaded ${id}`);
  if (!/Daily · 19 Dec/.test(await page.textContent('#setup-title'))) fail(`board title "${await page.textContent('#setup-title')}"`);
  // ◀ ▶ by the title: Today, ▶ off (no days ahead), one dot per day
  if ((await page.textContent('#daily-day')) !== 'Today') fail(`day label "${await page.textContent('#daily-day')}"`);
  if (!(await page.isDisabled('[data-day-step="1"]')) || !(await page.isEnabled('[data-day-step="-1"]'))) fail('day arrows wrong for today');
  if ((await page.$$eval('#daily-dots i', (d) => d.length)) !== 4) fail('one dot per day');
  if ((await page.$$eval('#daily-medals li', (d) => d.length)) !== 3) fail('expected 3 daily medal targets');
  if (await page.$('#daily-day option, select#daily-day')) fail('the day dropdown is back');
  await axeScan(page, 'setup: daily board');
  await page.screenshot({ path: `${out}daily-board.png` });
  await page.tap(GO);
  const st = await page.evaluate(() => ({ mode: window.__game.gameMode, laps: window.__game.race.config.laps }));
  if (st.mode !== 'timetrial' || st.laps !== 1) fail(`race ${JSON.stringify(st)}`);
  // no corner names pop up while racing (removed on request)
  await page.waitForTimeout(8000);
  if (/-style/.test(await page.textContent('#toast'))) fail('a corner callout showed while racing');
  await page.screenshot({ path: `${out}daily-racing.png` });
  await page.waitForSelector('#results:not(.hidden)', { timeout: 150000 });
  if (!(await page.isVisible('#results-daily-share'))) fail('no Share on the daily results');
  if (!(await page.isVisible('#results-medal'))) fail('no medal on the daily results');
  if ((await page.textContent('#results-medal-name')) !== 'Gold') fail(`expected Gold medal for ?bot, got "${await page.textContent('#results-medal-name')}"`);
  if (await page.isVisible('#results-challenge')) fail('the Time Trial Share shows on a daily');
  // a daily always has Share on top (yellow) and Race again second, PB or not
  const order = await page.$$eval('#results .results-actions .btn', (bs) => bs.filter((b) => b.offsetParent).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((b) => b.id));
  if (order[0] !== 'results-daily-share' || order[1] !== 'results-again') fail(`daily results buttons ${order.join()}`);
  if (!(await page.$eval('#results-daily-share', (b) => b.classList.contains('primary')))) fail('daily Share is not yellow');
  await page.fill('#name-input', 'Bot');
  await page.tap('#submit-form button');
  await page.waitForFunction(() => /Saved|Could not|reproduce|not/.test(document.querySelector('#board-status').textContent), null, { timeout: 30000 });
  if (!/^Saved as /.test(await page.textContent('#board-status'))) fail(`submit said "${await page.textContent('#board-status')}"`);
  // a post on today's daily offers a phone ping when someone beats it
  await page.waitForSelector('#results-push:not(.hidden)', { timeout: 5000 }).catch(() => fail('no "Tell me if someone beats this" after a daily post'));
  await page.tap('#results-daily-share');
  await page.waitForFunction(() => /Copied/.test(document.querySelector('#toast').textContent), null, { timeout: 5000 }).catch(() => fail('Share did not copy'));
  const card = await page.evaluate(() => navigator.clipboard.readText());
  console.log('daily share card', JSON.stringify(card));
  if (!/^I did today's Kart Racer track in \d:\d\d\.\d{3}.*Think you can beat it\?/.test(card) || !card.includes('?daily=2026-12-19')) fail(`share card "${card}"`);
  if ((await page.textContent('#results-sub')) !== 'Daily · 19 Dec') fail(`results sub "${await page.textContent('#results-sub')}"`);
  if (await page.isVisible('#results-laps li')) fail('a 1-lap daily lists its lap');
  await pinnedButtons(page, 'daily');
  await axeScan(page, 'daily results');
  await page.screenshot({ path: `${out}daily-results.png` });
  // revisiting today's board marks earned medals
  await page.tap('#results [data-action="menu"]');
  await page.waitForSelector('#title:not(.hidden)');
  await page.tap('#title [data-action="daily"]');
  await page.waitForSelector('#daily-medals .daily-medal.won', { timeout: 5000 }).catch(() => fail('earned daily medal not ticked on board'));
  // an archive day by its link: straight to its board
  await page.goto(`${base}?test&daily=2026-12-17`);
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)', { timeout: 20000 }).catch(() => fail('?daily= did not open the board'));
  if ((await page.evaluate(() => window.__game.world.def.id)) !== 'daily-2026-12-17') fail('?daily= loaded the wrong day');
  // a swipe to the left brings the newer day, ◀ goes back, → forward, and a swipe past today stays put
  await swipe(page, '#setup .panel', -140);
  if (!(await dayIs(page, 'daily-2026-12-18'))) fail('a swipe did not switch to daily-2026-12-18');
  if ((await page.textContent('#daily-day')) !== 'Yesterday') fail(`day label "${await page.textContent('#daily-day')}"`);
  await page.tap('[data-day-step="-1"]');
  if (!(await dayIs(page, 'daily-2026-12-17'))) fail('◀ did not switch to daily-2026-12-17');
  if (!/Daily · 17 Dec/.test(await page.textContent('#setup-title'))) fail(`board title "${await page.textContent('#setup-title')}"`);
  await page.keyboard.press('ArrowRight');
  if (!(await dayIs(page, 'daily-2026-12-18'))) fail('→ did not switch to daily-2026-12-18');
  await swipe(page, '#setup .panel', -140);
  if (!(await dayIs(page, 'daily-2026-12-19'))) fail('a second swipe did not switch to daily-2026-12-19');
  await swipe(page, '#setup .panel', -140);
  await page.waitForTimeout(500);
  if ((await page.evaluate(() => window.__game.world.def.id)) !== 'daily-2026-12-19') fail('swiped past today');
  // a day ahead is refused
  await page.goto(`${base}?test&daily=2026-12-25`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 20000 });
  if (await page.isVisible('#setup')) fail('a day ahead opened');
  // Quick race from a daily goes back to a real track; its Daily row races a day's track vs CPU, 3 laps, no board
  await page.goto(`${base}?test&daily=2026-12-17`);
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)', { timeout: 20000 });
  await page.evaluate(() => window.__game.toTitle());
  await openSetupTracks(page, 'race', true);
  if (/^daily-/.test(await page.evaluate(() => window.__game.world.def.id))) fail('Quick race kept the daily track');
  if (!(await page.isVisible('#setup [data-choice="daily"]'))) fail('no Daily row on Quick race');
  await page.tap('#setup [data-day="-1"]');
  await page.screenshot({ path: `${out}daily-row.png` });
  await setupToPlay(page, true);
  const cpu = await page.evaluate(() => ({ track: window.__game.world.def.id, mode: window.__game.gameMode, laps: window.__game.race.config.laps, karts: window.__game.sim.racers.length }));
  if (JSON.stringify(cpu) !== JSON.stringify({ track: 'daily-2026-12-18', mode: 'race', laps: 3, karts: 8 })) fail(`Quick race daily ${JSON.stringify(cpu)}`);
  await browser.close();
}

/** Rampage (docs/rampage-plan.md): the title card, its board step, then the hunter driving (?bot): the tip, takedowns, the HUD, the results. ~2 min. */
async function rampageRun() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const fail = (m) => errors.push(`rampage: ${m}`);
  page.on('pageerror', (e) => fail(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fail(m.text()); });
  // the board's POST is re-simulated in Node, with every CPU kart: a browser run must score the same there
  await serveScores(page, 'rampage');
  // ?rampage (no ?bot) opens the Rampage board
  await page.goto(`${base}?test&rampage`);
  await page.waitForSelector('#setup [data-step="rampage"]:not(.hidden)', { timeout: 60000 }).catch(() => fail('?rampage did not open the Rampage board'));
  // the title card: straight to the board step, then Play
  await page.goto(`${base}?test&bot`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 60000 });
  await page.tap('#title [data-action="rampage"]');
  await page.waitForSelector('#setup [data-step="rampage"]:not(.hidden)', { timeout: 5000 }).catch(() => fail('the Rampage card did not open its board step'));
  const facts = await page.textContent('#rampage-facts');
  if (!/^30 s · wrecks add time/.test(facts)) fail(`facts read "${facts}"`);
  await page.waitForFunction(() => !document.querySelector('#rampage-lb').textContent.includes('Loading'), null, { timeout: 8000 }).catch(() => fail('the Rampage board never loaded'));
  if (!(await page.isVisible('#rampage-map svg'))) fail('no Scrapyard map on the board step');
  if ((await page.textContent('#rampage-best')) !== 'no run yet') fail('a first visit should have no best');
  await page.screenshot({ path: `${out}rampage-board.png` });
  await axeScan(page, 'rampage board');
  await page.tap(GO);
  await page.waitForFunction(() => window.__game?.race?.phase === 'racing' && window.__game.world.def.id === 'scrapyard', null, { timeout: 60000 })
    .catch(() => fail('Play did not start a run on the Scrapyard'));
  if ((await page.textContent('#drift-tip')) !== 'Wreck karts for more time' || !(await page.isVisible('#drift-tip'))) fail('no first-run tip after GO');
  await page.waitForFunction(() => document.querySelector('#drift-tip').classList.contains('hidden'), null, { timeout: 10000 }).catch(() => fail('the first-run tip stayed up past 5 s'));
  if (!(await page.evaluate(() => document.body.classList.contains('rampage')))) fail('no Rampage HUD');
  if (!(await page.isVisible('#hud-takedowns')) || (await page.isVisible('#hud-pos-wrap'))) fail('points should show where the place sits');
  if (!/^0:[23]\d$/.test(await page.textContent('#hud-time'))) fail(`clock reads ${await page.textContent('#hud-time')}`);
  // the frenzy: watched from here, since a run lasts about a minute
  await page.evaluate(() => {
    window.__seen = {};
    setInterval(() => {
      const has = (c) => document.body.classList.contains(c);
      if (/^\+[\d.]+ SEC$/.test(document.querySelector('#hud-bonus').textContent) && document.querySelector('#hud .hud-top-left').classList.contains('gain')) window.__seen.bonus = true;
      if (has('rampage-low') && getComputedStyle(document.querySelector('#frenzy-edge')).opacity > 0) window.__seen.edge = true;
      if (has('rampage-frenzy') && document.querySelector('#hud-points-label').textContent === 'POINTS x2') window.__seen.double = true;
    }, 100);
  });
  await page.waitForFunction(() => window.__game.sim.rampage.takedowns > 0 && document.querySelector('#td-callout').textContent.includes('TAKEDOWN'), null, { timeout: 80000, polling: 50 })
    .catch(() => fail('no takedown (or no TAKEDOWN! callout) in the first 80 s'));
  if (!(await page.evaluate(() => document.querySelector('#track-map .wrecked')))) fail('the wrecked kart is not grey on the map');
  await page.screenshot({ path: `${out}rampage-takedown.png` });
  // the CPU karts are instanced: 127 full models would be thousands of draw calls
  const calls = await page.evaluate(() => window.__game.renderer.info.render.calls);
  if (calls > 400) fail(`${calls} draw calls a frame with 128 karts`);
  if (!(await page.evaluate(() => window.__game.crowd.bodies.some((b) => b.count > 0)))) fail('no CPU karts drawn');
  if (Number(await page.textContent('#hud-score')) < 1) fail('the HUD did not count the takedown');
  await page.waitForSelector('#results:not(.hidden)', { timeout: 150000 }).catch(() => fail('the run never reached the results'));
  const score = await page.evaluate(() => window.__game.sim.rampage.score);
  const seen = await page.evaluate(() => window.__seen);
  for (const k of ['bonus', 'edge', 'double']) if (!seen[k]) fail(`never saw the ${k === 'bonus' ? 'time bonus' : k === 'edge' ? 'red edge' : 'double points label'}`);
  await pinnedButtons(page, 'rampage');
  // another go is one tap away: no scrolling to reach it
  if (!(await page.evaluate(() => { const r = document.querySelector('#results-again').getBoundingClientRect(); return r.bottom <= document.querySelector('#results .panel').getBoundingClientRect().bottom; }))) fail('Race again is below the fold');
  if (!(await page.isVisible('#results-medal'))) fail('no medal line on the results');
  if (!(await page.evaluate(() => document.querySelector('#results-again').classList.contains('primary')))) fail('Race again should lead the Rampage results');
  if ((await page.textContent('#results-title')) !== 'Time!') fail('results title is not Time!');
  if (!(await page.textContent('#results-total')).startsWith(`${score} point`)) fail('results do not show the score');
  if (score > 0 && !(await page.isVisible('#results-rampage-share'))) fail('no Share after a scoring run');
  // ?bot never posts by itself: the button does, and Node re-runs the replay with all 127 CPU karts
  if (score > 0) {
    await page.fill('#name-input', 'Hunter');
    await page.tap('#submit-form button');
    await page.waitForFunction(() => /^Saved/.test(document.querySelector('#board-status').textContent), null, { timeout: 30000 })
      .catch(async () => fail(`the run did not save: "${await page.textContent('#board-status')}"`));
  }
  await page.screenshot({ path: `${out}rampage-results.png` });
  await axeScan(page, 'rampage results');
  await page.tap('#results [data-action="menu"]');
  await page.waitForSelector('#title:not(.hidden)', { timeout: 5000 }).catch(() => fail('Menu did not reach the title'));
  if (await page.evaluate(() => document.body.classList.contains('rampage') || window.__game.world.def.id === 'scrapyard')) fail('the title kept the Rampage world or HUD');
  await page.tap('#title [data-action="rampage"]');
  await page.waitForSelector('#setup [data-step="rampage"]:not(.hidden)');
  if (score > 0 && !(await page.textContent('#rampage-best')).startsWith(`${score} point${score === 1 ? '' : 's'}`)) fail(`the board step's best reads "${await page.textContent('#rampage-best')}" after ${score}`);
  await browser.close();
}

/** Climb (docs/climb-plan.md): the title card, a race, the ladder, the next race, one retry, run over, your best on the title. ?bot drives; races are run fast. ~1 min. */
async function climbRun() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const fail = (m) => errors.push(`climb: ${m}`);
  page.on('pageerror', (e) => fail(e.message));
  page.on('console', (m) => { if (m.type() === 'error') fail(m.text()); });
  await page.route('**/api/scores**', (r) => r.fulfill({ json: { configured: false } }));
  await page.goto(`${base}?test&bot`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 60000 });
  await page.tap('#title [data-action="climb"]');
  const until = (what, fn, arg = null, timeout = 60000) => page.waitForFunction(fn, arg, { timeout, polling: 50 }).catch(() => fail(what));
  const racing = (n) => until(`race ${n} did not start`, (n) => window.__game.race?.phase === 'racing' && window.__game.climb.run?.race === n && window.__game.screen === 'race', n);
  const at = () => page.evaluate(() => ({ karts: window.__game.racers.length, hud: document.querySelector('.hud-lap').innerText.replace(/\s+/g, ' ').trim(), track: window.__game.world.def.id }));
  await racing(1);
  const first = await at();
  if (first.karts !== 8 || first.hud !== 'RACE 1 LAP 1/3') fail(`the first race reads ${JSON.stringify(first)}`);
  await page.screenshot({ path: `${out}climb-race.png` });
  // no restart mid-race: it would be a free retry
  await page.evaluate(() => window.__game.setPaused(true));
  if (await page.isVisible('#pause [data-action="restart"]')) fail('a Climb race can be restarted');
  if (!/^Race 1 · Easy/.test(await page.textContent('#pause-info'))) fail(`pause reads ${await page.textContent('#pause-info')}`);
  await page.evaluate(() => window.__game.setPaused(false));
  // eight sim steps a frame, so a race takes seconds
  await page.evaluate(() => {
    const g = window.__game;
    const tick = g.tick.bind(g);
    g.tick = (dt) => { tick(dt); for (let i = 0; i < 7 && g.screen === 'race'; i++) tick(dt); };
  });
  const ladder = () => page.waitForSelector('#climb:not(.hidden)', { timeout: 120000 }).catch(() => fail('no ladder after a race'));
  await ladder();
  const read = () => page.evaluate(() => ({ title: document.querySelector('#climb-title').textContent, now: document.querySelector('#climb-ladder .now')?.innerText.replace(/\s+/g, ' '), rows: document.querySelectorAll('#climb-ladder li').length, go: document.querySelector('#climb-go').textContent }));
  let card = await read();
  if (!/^(You won!|\d\w\w! You're through)$/.test(card.title) || card.now !== '2 Medium Next' || card.rows !== 6 || card.go !== 'Start race 2') fail(`the ladder reads ${JSON.stringify(card)}`);
  await page.waitForTimeout(300);
  await axeScan(page, 'climb ladder');
  for (const [name, width, height] of [['up', 390, 664], ['se', 320, 568], ['side', 750, 342], ['sidese', 568, 320]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const over = await page.evaluate(() => { const p = document.querySelector('#climb .panel'); return Math.max(p.scrollHeight - p.clientHeight, p.getBoundingClientRect().bottom - innerHeight); });
    if (over > 2) fail(`the ladder scrolls by ${over} on ${width}x${height}`);
    await page.screenshot({ path: `${out}climb-ladder-${name}.png` });
  }
  await page.setViewportSize(devices['iPhone 13'].viewport);
  // miss a race on purpose: every CPU kart is home already
  const miss = async (n) => {
    await racing(n);
    await page.evaluate(() => { for (const r of window.__game.racers.slice(1)) { r.finishTime = 20; r.race.phase = 'finished'; } });
  };
  await page.tap('#climb-go');
  await racing(2);
  const second = await at();
  if (second.track === first.track || second.karts !== 8 || !second.hud.startsWith('RACE 2')) fail(`the second race reads ${JSON.stringify(second)}`);
  await miss(2);
  await until('no pill on the last lap outside the top 3', () => /^Top 3 goes through! Catch \w+$/.test(document.querySelector('#climb-warn:not(.hidden)')?.textContent ?? ''));
  await ladder();
  card = await read();
  if (!/^\d\w\w\. One more try$/.test(card.title) || card.now !== '2 Medium Retry' || card.go !== 'Retry race 2') fail(`the retry reads ${JSON.stringify(card)}`);
  await page.screenshot({ path: `${out}climb-retry.png` });
  await page.tap('#climb-go');
  await racing(2);
  if ((await at()).track !== second.track) fail('a retry should be on the same track');
  await miss(2);
  await page.waitForSelector('#results:not(.hidden)', { timeout: 120000 }).catch(() => fail('the run is over, but no results'));
  await pinnedButtons(page, 'climb');
  if ((await page.textContent('#results-title')) !== 'Run over!' || (await page.textContent('#results-total')) !== 'Race 2') fail(`results read ${await page.textContent('#results-title')} ${await page.textContent('#results-total')}`);
  if (!(await page.isVisible('#results-badge'))) fail('a first race cleared is a new best');
  await page.screenshot({ path: `${out}climb-results.png` });
  await axeScan(page, 'climb results');
  await page.tap('#results-again');
  await racing(1);
  if ((await at()).track === first.track) fail('a new run should have a new track');
  await page.evaluate(() => window.__game.toTitle());
  if ((await page.textContent('#title-climb-note')) !== 'Your best: race 2, Medium.') fail(`the title card reads ${await page.textContent('#title-climb-note')}`);
  if (await page.evaluate(() => document.body.classList.contains('climb'))) fail('the Climb HUD outlived the run');
  await browser.close();
}

/** Driving school (docs/rivals-school-plan.md, B): the title card, the drills, Watch then your turn, the coach, a drill to three stars (?bot: the example driver). ~1 min. */
async function schoolRun() {
  const browser = await chromium.launch({ args: GL_ARGS });
  const page = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
  const fail = (m) => errors.push(`school: ${m}`);
  page.on('pageerror', (e) => fail(e.message));
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 60000 });
  if ((await page.textContent('#title-school-stars')).trim() !== '0/27') fail('a new player should have 0/27 stars');
  // six cards: the logo keeps clear of the corner buttons and nothing runs off, down to the smallest phones
  for (const [width, height] of [[390, 664], [375, 553], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const t = await page.evaluate(() => {
      const r = (q) => document.querySelector(`#title ${q}`).getBoundingClientRect();
      return { clash: r('.logo').top < r('.title-corner .gear').bottom, over: Math.max(r('.title-main').bottom - innerHeight, r('.logo').right - innerWidth) };
    });
    if (t.clash || t.over > 0) fail(`the title does not fit ${width}x${height} ${JSON.stringify(t)}`);
    await page.tap('#title [data-action="school"]');
    const over = await page.evaluate(() => [...document.querySelectorAll('.drill')].map((d) => {
      d.click();
      const p = document.querySelector('#setup .panel');
      return p.scrollHeight - p.clientHeight;
    }));
    if (over.length !== 9 || over.some((n) => n > 2)) fail(`the drills scroll on ${width}x${height}: ${over}`);
    await page.tap('#setup [data-step="school"] [data-action="back"]');
  }
  await page.setViewportSize(devices['iPhone 13'].viewport);
  await page.tap('#title [data-action="school"]');
  await page.waitForTimeout(300);
  await axeScan(page, 'driving school');
  await page.screenshot({ path: `${out}school-drills.png` });
  // Watch: the example driver drives your kart, with its hands on the buttons, then it's your turn
  await page.tap('[data-drill="first-drift"]');
  await page.tap('#setup [data-action="school-demo"]');
  await page.waitForFunction(() => window.__game.player.kart.driftDir !== 0 && document.querySelector('[data-touch="drift"].pressed'), null, { timeout: 40000, polling: 30 })
    .catch(() => fail('the demo never showed DRIFT held'));
  if (!(await page.isVisible('#drift-tip'))) fail('the coach says nothing in the demo');
  await page.screenshot({ path: `${out}school-demo.png` });
  await page.waitForFunction(() => !window.__game.school.demo && window.__game.race?.phase === 'racing', null, { timeout: 60000 }).catch(() => fail('no "your turn" after the demo'));
  if (await page.evaluate(() => !!document.querySelector('#touch.demo, #touch .pressed'))) fail('the demo left its hands on the buttons');
  await page.waitForSelector('#ghost-tag:not(.hidden)', { timeout: 15000 }).catch(() => fail('no example ghost beside you'));
  // hands off: straight on into the barrier, no star, and a way to see how
  await page.waitForSelector('#results:not(.hidden)', { timeout: 60000 }).catch(() => fail('a failed drill never ended'));
  if (!(await page.isVisible('#school-watch')) || (await page.evaluate(() => localStorage.getItem('kart-racer:school:v1')))) fail('a failed drill should offer Watch how and save nothing');
  await axeScan(page, 'drill result');
  await page.tap('#school-list');
  await page.waitForSelector('#setup [data-step="school"]:not(.hidden)', { timeout: 5000 }).catch(() => fail('All drills did not open the drills'));
  if (await page.evaluate(() => document.body.classList.contains('school') || window.__game.world.def.id === 'school')) fail('the title kept the school world or HUD');
  // the example driver earns three; the rocket start goes three rounds
  for (const id of ['hairpin', 'rocket']) {
    await page.goto(`${base}?test&bot&school=${id}`);
    await page.waitForSelector('#results:not(.hidden)', { timeout: 90000 }).catch(() => fail(`${id} never reached its result`));
    if ((await page.textContent('#results-title')) !== 'Three stars!') fail(`${id}: "${await page.textContent('#results-title')}"`);
    await page.screenshot({ path: `${out}school-${id}.png` });
  }
  const starts = await page.$$eval('#results-laps li', (l) => l.map((e) => e.textContent));
  if (starts.filter((t) => /^Start \d: (Right on GO!|Too late|[\d.]+ s (early|late))$/.test(t)).length !== 3) fail(`Rocket start should list its three presses: ${starts.join(' | ')}`);
  await page.goto(`${base}?test`);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 60000 });
  if ((await page.textContent('#title-school-stars')).trim() !== '6/27') fail('the title does not count the stars');
  await browser.close();
}

// ONLY=live (or challenge, gp, daily, rampage, climb, school, landscape, controls or phone) runs just that part;
// ONLY=menus (keyboard, axe, naming, PWA) and ONLY=drive (the desktop and phone races) are the rest of core, so parts can run side by side;
// ONLY=core runs everything but the challenge and live parts
const only = process.env.ONLY;
const core = !only || only === 'core';
if (core || only === 'daily') await dailyTrackRun();
if (core || only === 'daily') await rivalAlertRun();
if (core || only === 'menus') {
  await keyboardAndA11y();
  await resultsNaming();
  await pwa();
}
if (core) {
  await randomAndGrandPrix();
  await allTracksTrial();
  await phoneDrive();
  await phoneControls();
  await landscapeMenus();
  await rampageRun();
  await climbRun();
  await schoolRun();
}
if (core || only === 'drive') {
  await keyboardDrift();
  await run('desktop', { viewport: { width: 1280, height: 720 } }, { fullRace: process.env.FULL === '1' });
  await run('desktop-tt', { viewport: { width: 1280, height: 720 } }, { fullRace: process.env.FULL === '1', mode: 'timetrial' });
  await run('phone-landscape', { ...devices['iPhone 13 landscape'] }, { fullRace: false });
  await run('phone-portrait', { ...devices['iPhone 13'] }, { fullRace: false });
  await run('android-portrait', { ...devices['Pixel 7'] }, { fullRace: false, track: 'dune-canyon' });
  await run('canyon', { viewport: { width: 1280, height: 720 } }, { fullRace: false, track: 'dune-canyon' });
}
if (only === 'landscape') await landscapeMenus();
if (only === 'controls') await phoneControls();
if (only === 'phone') await phoneDrive();
if (only === 'rampage') await rampageRun();
if (only === 'climb') await climbRun();
if (only === 'school') await schoolRun();
if (only === 'gp') {
  await randomAndGrandPrix();
  await allTracksTrial();
}
const liveServer = !only || only === 'challenge' || only === 'live' ? await startLiveServer() : null;
try {
  if (!only || only === 'challenge') await challenge();
  if (!only || only === 'live') await liveRace();
} finally {
  liveServer?.kill();
}

if (errors.length) {
  console.error('Console errors:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('ok');
