// Capture a real frame from an AI race for the app icon (scripts/icon/frame.png).
// The race is deterministic, so the same arguments give the same frame.
// Usage: npx vite --port 5199 &  then
//   node scripts/icon-frame.mjs [track] [moment] [angle] [out]
// It drives a Hard race with ?bot, stops at the `moment`-th time the player
// (red) runs side by side with a rival, keeps only the skid marks and dust of
// the last 2.5 s that lie behind both karts, and shoots from angle 0-3
// (0: front-left, 1: front-right, 2: head-on, 3: slightly left).
// DRIFT=1 only counts moments where the player is drifting (skid marks).
// frame.png = DRIFT=1 alpine-pass 0 2; frame-dune.png = dune-canyon 0 2 and
// frame-dune-bend.png = dune-canyon 0 1, both shot before the Dec 2026 sim changes.
import { chromium } from 'playwright';

const [track = 'dune-canyon', moment = '0', angle = '2', out = 'scripts/icon/frame.png'] = process.argv.slice(2);
const ANGLES = [0.6, -0.6, 0, 0.3];
const url = process.env.URL ?? 'http://localhost:5199/';
const drift = process.env.DRIFT === '1';

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 420, height: 420 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error(e.message));
await page.addInitScript(
  (id) => localStorage.setItem('kart-racer:settings', JSON.stringify({ trackId: id, quality: 'high', difficulty: 'hard' })),
  track,
);
await page.goto(`${url}?test&bot`);
await page.waitForSelector('#title:not(.hidden)', { timeout: 90_000 });
await page.addStyleTag({ content: '#app > *:not(#scene){display:none!important}' });
await page.evaluate(() => {
  const g = window.__game;
  g.startRace('race');
  g.paused = true; // the page's own loop only redraws; we step the sim here
  g.chase.update = () => {};
  g.steps = 0; g.lastCap = -999; g.hist = []; g.found = 0;
});

for (;;) {
  const r = await page.evaluate(({ want, drift }) => {
    const g = window.__game, STEP = 1 / 60;
    for (let i = 0; i < 300; i++) {
      g.paused = false; g.tick(STEP); g.paused = true; g.render(STEP);
      g.steps++; g.hist.push(g.skids.cursor);
      const p = g.sim.player, k = p.kart;
      if (p.race.phase !== 'racing' && g.steps > 400) return 'end';
      if (g.steps - g.lastCap < 180 || p.race.raceTime < 4) continue;
      let best = null, bd = 1e9;
      for (const o of g.sim.racers) if (o !== p) {
        const d = Math.hypot(o.kart.x - k.x, o.kart.z - k.z);
        if (d < bd) { bd = d; best = o; }
      }
      const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw);
      if (bd > 4.2 || bd < 1.9) continue;
      if (drift && k.driftDir === 0) continue;
      if (Math.abs((best.kart.x - k.x) * fx + (best.kart.z - k.z) * fz) > 1.0) continue;
      g.lastCap = g.steps;
      if (g.found++ < want) continue;
      g.rival = best;
      // What a photo would show: marks laid in the last 2.5 s, behind both karts
      const ahead = (x, z) => Math.min(...[k, best.kart].map((q) => (x - q.x) * fx + (z - q.z) * fz)) > -0.6;
      const sk = g.skids, from = g.hist[Math.max(0, g.hist.length - 150)], to = sk.cursor;
      const recent = (j) => (from <= to ? j >= from && j < to : j >= from || j < to);
      const M = sk.dummy.matrix.constructor, m = new M(), zero = new M().makeScale(0, 0, 0);
      for (let j = 0; j < sk.capacity; j++) {
        sk.mesh.getMatrixAt(j, m);
        if (!recent(j) || ahead(m.elements[12], m.elements[14])) sk.mesh.setMatrixAt(j, zero);
      }
      sk.mesh.instanceMatrix.needsUpdate = true;
      for (const ps of [g.smoke, g.sparks]) for (const pt of ps.particles) if (pt.life > 0 && ahead(pt.x, pt.z)) pt.life = 0;
      g.smoke.update(0, -1.5); g.sparks.update(0, 9);
      return 'hit';
    }
    return 'more';
  }, { want: Number(moment), drift });
  if (r === 'end') throw new Error('race ended before that moment');
  if (r === 'hit') break;
}
await page.setViewportSize({ width: 1024, height: 1024 });
await page.evaluate((ang) => {
  const g = window.__game, k = g.sim.player.kart, q = g.rival.kart, cam = g.chase.camera;
  const cx = (k.x + q.x) / 2, cz = (k.z + q.z) / 2, d = Math.hypot(q.x - k.x, q.z - k.z);
  const yaw = k.yaw + ang, dist = 7 + d * 0.8;
  cam.fov = 42; cam.aspect = 1; cam.updateProjectionMatrix();
  cam.position.set(cx + Math.sin(yaw) * dist, 1.8 + dist * 0.33, cz + Math.cos(yaw) * dist);
  cam.lookAt(cx, 0.6, cz);
  g.render(0);
}, ANGLES[Number(angle)]);
await page.waitForTimeout(200);
await page.screenshot({ path: out });
await browser.close();
console.log('wrote', out);
