import { chromium, devices } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';
import { STYLES } from './ctl.mjs';
const out = 'v3'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto('http://localhost:5199/?test&bot', { waitUntil: 'load' });
await page.waitForSelector('#title [data-action="quick"]', { timeout: 60000 });
await page.tap('#title [data-action="quick"]');
await page.waitForSelector('#setup [data-step="track"]:not(.hidden)');
await page.tap('#setup [data-track="alpine-pass"]');
const NEXT = '#setup .setup-step:not(.hidden) [data-action="next"]';
await page.tap(NEXT); await page.waitForSelector('#setup [data-step="kart"]:not(.hidden)');
await page.tap(NEXT); await page.waitForSelector('#setup [data-step="difficulty"]:not(.hidden)');
await page.tap('#setup .setup-step:not(.hidden) [data-action="go"]');
await page.waitForTimeout(14000);
await page.evaluate(() => window.__game.setPaused?.(true)).catch(() => {});
const data = await page.evaluate(() => {
  const g = window.__game; const w = g.world; const sim = g.sim;
  return { samples: w.path.samples.map((p) => [p.x, p.z, p.curvature, p.s]), width: w.path.def.width, startAt: w.path.def.startAt, length: w.path.length,
    karts: sim.racers.map((r) => ({ x: r.kart.x, z: r.kart.z, yaw: r.kart.yaw })) };
});
writeFileSync('t3/data.json', JSON.stringify(data));
const { follow, today, headingUp } = await import('./lib.mjs?' + Date.now());
const speed = await page.$eval('#hud-speed', (e) => e.textContent);
await page.evaluate(() => {
  document.querySelector('#pause')?.classList.add('hidden');
  const st = document.createElement('style'); st.id = 'mkbase';
  st.textContent = `#touch,#track-map{visibility:hidden!important}
  #mk{position:absolute;inset:0;z-index:30;pointer-events:none;font-family:var(--font);color:#fff}
  #mk .mb{position:absolute;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;font-weight:900;letter-spacing:.5px;line-height:1.05;text-align:center}
  #mk .mb svg{fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
  #mk .w{position:absolute;text-shadow:0 3px 0 #1f2a44;font-weight:800}
  #mk .sq{position:absolute;border-radius:16px;background:rgba(31,42,68,.32)}
  #mk .round{position:absolute;border-radius:50%;background:rgba(31,42,68,.45);box-shadow:0 0 0 3px rgba(255,255,255,.9),0 3px 0 4px rgba(31,42,68,.6)}
  #mk .spd{position:absolute;left:50%;transform:translateX(-50%);background:#1f2a44;border-radius:999px;padding:2px 10px;font-weight:900;font-style:italic;font-size:17px;white-space:nowrap}
  #mk .spd small{font-size:11px;margin-left:3px;font-style:normal}
  #mk .band{position:absolute;left:0;right:0;bottom:0;height:150px;background:linear-gradient(rgba(31,42,68,0),rgba(31,42,68,.45))}`;
  document.head.appendChild(st);
});
const sq = (x, y, s) => `<div class="sq" style="left:${x}px;top:${y}px;width:${s}px;height:${s}px">${today(s)}</div>`;
const nav = (cx, cy, s, pill) => `<div class="round" style="left:${cx - s / 2}px;top:${cy - s / 2}px;width:${s}px;height:${s}px">${follow(s, 200, headingUp, s / 2, s * 0.62, true)}${pill ? `<div class="spd" style="top:${s - 30}px">${speed}<small>km/h</small></div>` : ''}</div>`;

// HUD moves: [selector, css for the wrapper] ; hide: selectors made invisible
const LAYOUTS = {
  twin: {
    html: sq(12, 70, 116) + nav(320, 128, 116, false),
    moves: [['#hud-pos-wrap', 'left:50%;top:66px;transform:translateX(-50%)'], ['.hud-bottom', 'left:50%;top:116px;transform:translateX(-50%)'], ['#hud-gaps', 'left:50%;top:200px;transform:translateX(-50%)']],
    ctl: { stick: [88, 572, 136], drift: [302, 572, 136], boost: [302, 448, 92], back: [88, 456, 60] },
  },
  dash: {
    html: '<div class="band"></div>' + sq(136, 62, 118) + nav(195, 598, 104, true),
    moves: [['#hud-pos-wrap', 'right:16px;top:70px'], ['#hud-gaps', 'left:16px;top:78px'], ['.hud-items', 'left:50%;top:496px;transform:translateX(-50%)']],
    hide: ['.hud-bottom'],
    ctl: { stick: [70, 592, 120], drift: [320, 592, 120], boost: [320, 472, 88], back: [70, 480, 56] },
  },
  column: {
    html: nav(195, 132, 132, true) + '<div class="band"></div>' + sq(150, 552, 90),
    moves: [['#hud-pos-wrap', 'right:16px;top:86px'], ['#hud-gaps', 'left:16px;top:96px'], ['.hud-items', 'left:50%;top:210px;transform:translateX(-50%)']],
    hide: ['.hud-bottom'],
    ctl: { stick: [70, 592, 120], drift: [320, 592, 120], boost: [320, 472, 88], back: [70, 480, 56] },
  },
};
async function shot(name, layout, style) {
  const L = LAYOUTS[layout];
  await page.evaluate(({ L, ctl }) => {
    document.querySelector('#mk')?.remove(); document.querySelector('#mkhide')?.remove();
    const mk = document.createElement('div'); mk.id = 'mk'; mk.innerHTML = L.html + ctl; document.querySelector('#app').appendChild(mk);
    const hide = [...(L.hide ?? []), ...L.moves.map((m) => m[0])];
    for (const [sel, css] of L.moves) {
      const c = document.querySelector(sel).cloneNode(true); c.removeAttribute('id');
      c.style.cssText = 'position:static;transform:none;margin:0;visibility:visible';
      const w = document.createElement('div'); w.className = 'w'; w.style.cssText += css; w.appendChild(c); mk.appendChild(w);
      if (sel === '#hud-gaps') c.style.justifyItems = 'center';
    }
    const st = document.createElement('style'); st.id = 'mkhide'; st.textContent = hide.map((s) => `#hud ${s}`).join(',') + '{visibility:hidden!important}'; document.head.appendChild(st);
  }, { L, ctl: STYLES[style](L.ctl) });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${out}/${name}.png` });
}
for (const s of ['today','j_slider','j_toy','j_puck','j_wheel']) await shot(`J-${s}`, 'twin', s);
await browser.close();
console.log('done');
