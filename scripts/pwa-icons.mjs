// Make the app icons and favicon from scripts/icon/frame.png, a real race
// frame (re-capture it with scripts/icon-frame.mjs): node scripts/pwa-icons.mjs
// The frame is brightened to the title screen's sky and sun first, and gets a
// KR3 sticker (yellow K, white R, the logo's 3 tile) on the sand under the karts,
// inside Android's circle. Font: scripts/icon/nunito-kr3.woff2 (Nunito 900
// italic, only the letters KARTCE3).
// - icon-192.png, icon-512.png, favicon.png: cropped closer, rounded, transparent corners
// - apple-touch-icon.png: cropped closer, square and opaque (iOS rounds it)
// - favicon.ico: 16, 32 and 48 px PNGs in one file, for browsers and tools that ask for it
// - icon-maskable-512.png: the whole frame, so the karts sit in Android's safe zone
import { chromium } from 'playwright';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('../', import.meta.url).pathname;
const pub = `${root}public/`;
const raw = `data:image/png;base64,${readFileSync(`${root}scripts/icon/frame.png`).toString('base64')}`;
const font = readFileSync(`${root}scripts/icon/nunito-kr3.woff2`).toString('base64');
/** Square crop of the 1024 frame for the small icons: closer on the karts, less ground. */
const CROP = { x: 72, y: 0, size: 880 };

const browser = await chromium.launch();
const page = await browser.newPage();
const frame = await page.evaluate(async ({ raw, font }) => {
  const face = new FontFace('KRN', `url(data:font/woff2;base64,${font})`, { style: 'italic', weight: '900' });
  document.fonts.add(await face.load());
  const im = new Image();
  im.src = raw;
  await im.decode();
  const S = 1024, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  // Brighter and warmer, sky blue from the top, a soft sun top-left
  g.filter = 'brightness(1.18) saturate(1.45) contrast(1.06)';
  g.drawImage(im, 0, 0, S, S);
  g.filter = 'none';
  g.globalCompositeOperation = 'screen';
  let gr = g.createLinearGradient(0, 0, 0, S);
  gr.addColorStop(0, 'rgba(95,180,255,0.55)');
  gr.addColorStop(0.45, 'rgba(95,180,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  gr = g.createRadialGradient(150, 80, 0, 150, 80, 900);
  gr.addColorStop(0, 'rgba(255,230,150,0.35)');
  gr.addColorStop(1, 'rgba(255,210,63,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'source-over';
  // KR3 sticker, stacked like the CSS logo (face, darker edge, ink drop)
  const F = (s) => `italic 900 ${s}px KRN`;
  const stack = (t, x, y, s, fill, mid) => {
    g.font = F(s);
    g.lineJoin = 'round';
    g.fillStyle = '#1f2a44'; g.fillText(t, x, y + s * 0.09);
    g.fillStyle = mid; g.fillText(t, x, y + s * 0.045);
    g.strokeStyle = '#1f2a44'; g.lineWidth = s * 0.06; g.strokeText(t, x, y);
    g.fillStyle = fill; g.fillText(t, x, y);
  };
  const tile = (cx, cy, s, rot) => {
    g.save();
    g.translate(cx, cy);
    g.rotate((rot * Math.PI) / 180);
    for (const [dy, col] of [[s * 0.16, '#1f2a44'], [s * 0.08, '#e0a800'], [0, '#ffd23f']]) {
      g.fillStyle = col;
      g.beginPath();
      g.roundRect(-s / 2, -s / 2 + dy, s, s, s * 0.17);
      g.fill();
    }
    g.fillStyle = '#1f2a44';
    g.font = F(s * 0.92);
    g.textAlign = 'center';
    g.fillText('3', -s * 0.02, s * 0.33);
    g.restore();
  };
  const size = 190, by = 845, ang = (-5 * Math.PI) / 180;
  g.save();
  g.translate(512, by);
  g.rotate(ang);
  g.font = F(size);
  const wK = g.measureText('K').width, wR = g.measureText('R').width;
  const ts = size * 0.62, x0 = -(wK + wR + ts * 1.1) / 2;
  stack('K', x0, 0, size, '#ffd23f', '#e0a800');
  stack('R', x0 + wK, 0, size, '#fff', '#c9d4e8');
  g.restore();
  const lx = x0 + wK + wR + ts * 0.62, ly = -size * 0.3;
  tile(512 + lx * Math.cos(ang) - ly * Math.sin(ang), by + lx * Math.sin(ang) + ly * Math.cos(ang), ts, 8);
  return c.toDataURL('image/png');
}, { raw, font });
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
