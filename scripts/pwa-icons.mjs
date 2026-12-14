// Make the app icons and favicon from scripts/icon/frame.png, a real race
// frame (re-capture it with scripts/icon-frame.mjs): node scripts/pwa-icons.mjs
// - icon-192.png, icon-512.png, favicon.png: cropped closer, rounded, transparent corners
// - apple-touch-icon.png: cropped closer, square and opaque (iOS rounds it)
// - favicon.ico: 16, 32 and 48 px PNGs in one file, for browsers and tools that ask for it
// - icon-maskable-512.png: the whole frame, so the karts sit in Android's safe zone
import { chromium } from 'playwright';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('../', import.meta.url).pathname;
const pub = `${root}public/`;
const frame = `data:image/png;base64,${readFileSync(`${root}scripts/icon/frame.png`).toString('base64')}`;
/** Square crop of the 1024 frame for the small icons: closer on the karts, less ground. */
const CROP = { x: 72, y: 0, size: 880 };

const browser = await chromium.launch();
const page = await browser.newPage();
async function render(file, size, { round = true, crop = true } = {}) {
  const png = await page.evaluate(async ({ frame, size, round, crop, CROP }) => {
    const img = new Image();
    img.src = frame;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    if (round) {
      g.beginPath();
      g.roundRect(0, 0, size, size, size * 0.22);
      g.clip();
    }
    const s = crop ? CROP : { x: 0, y: 0, size: img.width };
    g.drawImage(img, s.x, s.y, s.size, s.size, 0, 0, size, size);
    return c.toDataURL('image/png');
  }, { frame, size, round, crop, CROP });
  writeFileSync(`${pub}${file}`, Buffer.from(png.split(',')[1], 'base64'));
}
await render('icon-192.png', 192);
await render('icon-512.png', 512);
await render('favicon.png', 64);
await render('apple-touch-icon.png', 180, { round: false });
await render('icon-maskable-512.png', 512, { round: false, crop: false });
// favicon.ico: the ICO container takes PNG entries as they are
const sizes = [16, 32, 48];
const pngs = [];
for (const size of sizes) {
  await render('favicon.tmp.png', size);
  pngs.push(readFileSync(`${pub}favicon.tmp.png`));
}
unlinkSync(`${pub}favicon.tmp.png`);
await browser.close();
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); // type: icon
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((size, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(size, e);
  head.writeUInt8(size, e + 1);
  head.writeUInt16LE(1, e + 4); // planes
  head.writeUInt16LE(32, e + 6); // bits per pixel
  head.writeUInt32LE(pngs[i].length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
writeFileSync(`${pub}favicon.ico`, Buffer.concat([head, ...pngs]));
// Shrink the PNGs (pngquant, fetched by npx; not a project dependency)
for (const f of ['icon-192', 'icon-512', 'icon-maskable-512', 'apple-touch-icon', 'favicon']) {
  execFileSync('npx', ['-y', 'pngquant-bin@9', '--quality', '80-98', '--speed', '1', '--force', '--output', `${pub}${f}.png`, `${pub}${f}.png`]);
}
console.log('wrote public/icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png, favicon.png, favicon.ico');
