// Render the app icons for the web manifest from public/favicon.svg (the same
// art, so there is one source): node scripts/pwa-icons.mjs
// - icon-192.png, icon-512.png: the rounded tile, transparent corners
// - icon-maskable-512.png: full-bleed background with the kart inside the
//   80% safe zone, for Android's adaptive icon shapes
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const pub = new URL('../public/', import.meta.url).pathname;
const svg = readFileSync(`${pub}favicon.svg`, 'utf8');
const art = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
const kart = art.replace(/<rect width="64" height="64"[^>]*\/>/, '');

const browser = await chromium.launch();
async function render(file, size, markup, transparent) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0;background:transparent">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
  await page.screenshot({ path: `${pub}${file}`, omitBackground: transparent });
  await page.close();
}
await render('icon-192.png', 192, svg, true);
await render('icon-512.png', 512, svg, true);
await render(
  'icon-maskable-512.png',
  512,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#1f2a44"/><g transform="translate(32 32) scale(0.78) translate(-32 -30)">${kart}</g></svg>`,
  false,
);
await browser.close();
console.log('wrote public/icon-192.png, icon-512.png, icon-maskable-512.png');
