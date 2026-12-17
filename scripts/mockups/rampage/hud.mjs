import { chromium, devices } from 'playwright';
const out = 'scripts/out/rampage';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const NEXT = '#setup .setup-step:not(.hidden) [data-action="next"]';
const GO = '#setup .setup-step:not(.hidden) [data-action="go"]';
const WAIT = +(process.env.WAIT ?? 9000);
for (const [name, dev] of [['upright', devices['iPhone 13']], ['side', devices['iPhone 13 landscape']]]) {
  const ctx = await browser.newContext({ ...dev, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => localStorage.setItem('kr3:settings', JSON.stringify({ played: true, driftTip: true, muted: true })));
  const page = await ctx.newPage();
  await page.goto('http://localhost:5199/?test&bot', { waitUntil: 'load' });
  await page.waitForSelector('#title [data-action="quick"]', { timeout: 60000 });
  await page.tap('#title [data-action="quick"]');
  await page.waitForSelector('#setup [data-step="track"]:not(.hidden)');
  await page.tap('#setup [data-track="dune-canyon"]');
  await page.tap(NEXT);
  await page.waitForSelector('#setup [data-step="difficulty"]:not(.hidden)');
  await page.tap('#setup [data-difficulty="hard"]');
  await page.tap(GO);
  await page.waitForTimeout(WAIT);
  const info = await page.evaluate(() => {
    const g = window.__game;
    // freeze the loop on this frame
    window.requestAnimationFrame = () => 0;
    const me = g.models[0].root.position;
    const cam = g.chase.camera;
    // rival nearest in front of the camera
    let best = null, bd = 1e9;
    g.models.forEach((m, i) => {
      if (i === 0) return;
      const p = m.root.position; const d = Math.hypot(p.x - me.x, p.z - me.z);
      const v = p.clone().project(cam);
      if (v.z < 1 && Math.abs(v.x) < 0.8 && d < bd) { bd = d; best = i; }
    });
    if (best != null) {
      const m = g.models[best];
      m.root.position.y += 1.2; m.root.rotation.z += 1.3; m.root.rotation.x += 0.4; m.root.rotation.y += 0.7;
    }
    g.renderer.render(g.scene, cam);
    return { best, bd };
  });
  console.log(name, info);
  await page.evaluate(() => {
    const $ = (s) => document.querySelector(s);
    $('#pause')?.classList.add('hidden');
    const st = document.createElement('style');
    st.textContent = `#hud-gaps,#hud-best-wrap,#hud-split{display:none!important}
      .mk-left{display:flex;flex-direction:column;line-height:1}
      .mk-left .label{font-size:.75rem;font-weight:900;letter-spacing:1px;opacity:.85}
      .mk-tk{display:flex;flex-direction:column;align-items:center;line-height:1}
      .mk-tk b{font-size:2.6rem;font-weight:900;font-style:italic;text-shadow:0 3px 0 var(--ink)}
      .mk-tk small{font-size:.7rem;font-weight:900;letter-spacing:1px;margin-top:2px;text-shadow:0 2px 0 var(--ink)}
      .mk-chain{margin-top:4px;background:var(--purple,#8a4dff);color:#fff;border-radius:999px;padding:2px 10px;font-weight:900;font-style:italic;font-size:.95rem;box-shadow:0 3px 0 var(--ink)}
      #callout.mk{color:#c27bff;animation:none;opacity:1;transform:none}@media (max-height:500px){#callout.mk{font-size:46px;top:27%}}`;
    document.head.appendChild(st);
    $('.hud-lap').innerHTML = '<span class="label">TIME LEFT</span>';
    $('#hud-time').textContent = '0:47';
    $('#hud-time').style.cssText = 'font-size:1.9rem;font-weight:900;font-style:italic';
    $('#hud-pos-wrap').innerHTML = '<div class="mk-tk"><b>12</b><small>TAKEDOWNS</small><span class="mk-chain">x3 CHAIN</span></div>';
    const c = $('#callout'); c.textContent = 'TRIPLE TAKEDOWN!'; c.style.setProperty('--len', '16'); c.className = 'mk';
    // wrecked karts grey on the map
    const dots = [...document.querySelectorAll('#track-map svg circle')];
    dots.slice(0, 1).forEach((d) => d.setAttribute('fill', '#9aa3b8'));
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${out}/hud-${name}.png` });
  await ctx.close();
}
await browser.close();
