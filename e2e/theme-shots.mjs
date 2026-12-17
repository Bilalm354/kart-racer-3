// Screenshots of a race on each daily-only theme (beach, volcano, autumn): node e2e/theme-shots.mjs [base]
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:4173/';
const DAYS = { volcano: '2026-12-20', autumn: '2026-12-24', beach: '2026-12-27' };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const [theme, date] of Object.entries(DAYS)) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  await ctx.addInitScript((day) => {
    const shift = Date.parse(`${day}T12:00:00Z`) - Date.now();
    const RealDate = Date;
    const now = () => RealDate.now() + shift;
    // eslint-disable-next-line no-global-assign
    Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } };
  }, date);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(theme, 'error', e.message));
  await page.route('**/api/**', (route) => route.fulfill({ json: { entries: [] } }));
  await page.goto(`${base}?test&bot&daily=${date}`);
  await page.waitForSelector('#setup [data-step="board"]:not(.hidden)', { timeout: 20000 });
  const got = await page.evaluate(() => window.__game.world.def.theme);
  await page.tap('#setup .setup-step:not(.hidden) [data-action="go"]');
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `e2e/screenshots/theme-${theme}.png` });
  // the scenery alone: everything but the canvas hidden
  await page.addStyleTag({ content: '* { visibility: hidden !important } canvas { visibility: visible !important }' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `e2e/screenshots/theme-${theme}-clean.png` });
  console.log(theme, date, 'loaded theme', got);
  await ctx.close();
}
await browser.close();
