/** Draft Scrapyard layout for the Rampage mockups: solves closure, prints numbers, draws an SVG plan. */
import { writeFileSync, mkdirSync } from 'node:fs';
import { layoutPoints, TrackPath, type TrackPiece } from '../../../src/track/trackPath';
import { computeWalls } from '../../../src/track/walls';
import type { TrackDef } from '../../../src/track/tracks';

// two straights (by index) are solved so the loop closes
const L: TrackPiece[] = [
  { straight: 100 },           // 0 start + pinch C (solved)
  { turn: 90, r: 60 },         // 1 sweeper
  { straight: 110 },           // 2 pinch A
  { turn: 90, r: 55 },         // 3 sweeper
  { straight: 90 },            // 4 pinch B
  { turn: 90, r: 40 },         // 5
  { straight: 10 },            // 6
  { turn: 90, r: 40 },         // 7
  { straight: 60 },            // 8
  { turn: -180, r: 18 },       // 9 hairpin
  { straight: 60 },            // 10
  { turn: 90, r: 45 },         // 11
  { straight: 30 },            // 12 (solved)
  { turn: 90, r: 45 },         // 13 sweeper
];
const PAIR = (process.env.PAIR ?? '9,11').split(',').map(Number); const solveA = PAIR[0]!, solveB = PAIR[1]!;
function end(pcs: TrackPiece[]) { const r = layoutPoints(pcs, 1); const p = r.points; return r; }
function endXZ(pcs: TrackPiece[]): [number, number] {
  let x = 0, z = 0, h = 0;
  for (const p of pcs) {
    if ('straight' in p) { x += Math.sin(h) * p.straight; z += Math.cos(h) * p.straight; }
    else { const t = (p.turn * Math.PI) / 180; const n = 400; for (let i = 0; i < n; i++) { const m = h + t / n / 2; const c = 2 * p.r * Math.sin(Math.abs(t / n) / 2); x += Math.sin(m) * c; z += Math.cos(m) * c; h += t / n; } }
  }
  return [x, z];
}
const set = (a: number, b: number) => L.map((p, i) => i === solveA ? { straight: a } : i === solveB ? { straight: b } : p);
const a0 = (L[solveA] as { straight: number }).straight, b0 = (L[solveB] as { straight: number }).straight;
const e0 = endXZ(set(a0, b0)), ea = endXZ(set(a0 + 1, b0)), eb = endXZ(set(a0, b0 + 1));
const J = [[ea[0] - e0[0], eb[0] - e0[0]], [ea[1] - e0[1], eb[1] - e0[1]]];
const det = J[0]![0]! * J[1]![1]! - J[0]![1]! * J[1]![0]!;
const da = (-e0[0] * J[1]![1]! + e0[1] * J[0]![1]!) / det;
const db = (-J[0]![0]! * e0[1] + J[1]![0]! * e0[0]) / det;
const layout = set(+(a0 + da).toFixed(2), +(b0 + db).toFixed(2));
console.log('solved straights', (layout[solveA] as any).straight, (layout[solveB] as any).straight, 'gap', layoutPoints(layout).gap.toFixed(3));

const def: TrackDef = { id: 'scrapyard', name: 'Scrapyard', layout, width: 20, verge: 3, laps: 1, startAt: 0.01, boostPads: [], palette: { grass: 0, road: 0, sky: 0, horizon: 0 } } as TrackDef;
const path = new TrackPath(def);
const walls = computeWalls(path);
console.log('length', path.length.toFixed(0));
// piece start distances along the path (approx: scale layout arc lengths to path length)
const lens = layout.map((p) => 'straight' in p ? p.straight : Math.abs(p.turn) * Math.PI / 180 * p.r);
const tot = lens.reduce((s, v) => s + v, 0);
const startOf: number[] = []; { let acc = 0; for (const l of lens) { startOf.push(acc / tot * path.length); acc += l; } }
const mid = (i: number) => startOf[i]! + lens[i]! / tot * path.length / 2;
const pinches = [mid(2), mid(4), startOf[0]! + 60].map((s) => [s - 20, s + 20] as [number, number]);
const boxes = pinches.map(([s]) => s - 45);

const X = (p: { x: number }) => -p.x, Y = (p: { z: number }) => -p.z;
const xs = path.samples.map(X), ys = path.samples.map(Y), pad = 40;
const minX = Math.min(...xs) - pad, minY = Math.min(...ys) - pad - 30, w = Math.max(...xs) + pad - minX, h = Math.max(...ys) + pad - minY;
const line = path.samples.map((p, i) => `${i ? 'L' : 'M'}${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join('') + 'Z';
const wallSvg = walls.map((s) => { const dx = Math.sin(s.yaw) * s.length / 2, dz = Math.cos(s.yaw) * s.length / 2; return `<line x1="${-(s.x - dx)}" y1="${-(s.z - dz)}" x2="${-(s.x + dx)}" y2="${-(s.z + dz)}"/>`; }).join('');
const off = (s: number, lat: number) => { const f = path.frameAt(s); return { x: f.x + f.rx * lat, z: f.z + f.rz * lat }; };
let tyres = '';
for (const [a, b] of pinches) for (const side of [-1, 1]) for (let s = a; s <= b; s += 2.2) { const p = off(s, side * 6.6); tyres += `<circle cx="${X(p)}" cy="${Y(p)}" r="1.4"/>`; }
const boxSvg = boxes.map((s) => [-6, -3, 0, 3, 6].map((l) => { const p = off(s, l); return `<rect x="${X(p) - 1.2}" y="${Y(p) - 1.2}" width="2.4" height="2.4" transform="rotate(45 ${X(p)} ${Y(p)})"/>`; }).join('')).join('');
const label = (s: number, lat: number, t: string, c = '#fff') => { const p = off(s, lat); return `<text x="${X(p)}" y="${Y(p)}" fill="${c}">${t}</text>`; };
const st = path.frameAt(def.startAt * path.length) as any;
// 8 rivals spread evenly
const rivals = Array.from({ length: 8 }, (_, i) => off(def.startAt * path.length + (i + 1) * path.length / 9, (i % 2 ? 4 : -4)));
const cols = ['#4cc3ff', '#5ad06a', '#b06cff', '#ff8a3d', '#ff6fb0', '#2ec4b6', '#ffffff', '#9aa3b8'];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${w} ${h}" width="${Math.round(w * 2.2)}" height="${Math.round(h * 2.2)}" font-family="Nunito, sans-serif" font-weight="900" font-size="11">
<rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#8a6a4a"/>
<path d="${line}" fill="none" stroke="#6f5a46" stroke-width="${def.width + 8}" stroke-linejoin="round"/>
<path d="${line}" fill="none" stroke="#4a4d57" stroke-width="${def.width}" stroke-linejoin="round"/>
<path d="${line}" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="0.6" stroke-dasharray="4 4"/>
<g stroke="#1f2a44" stroke-width="1.6">${wallSvg}</g>
<g fill="#1f2a44" stroke="#3a3f4d" stroke-width=".5">${tyres}</g>
<g fill="#ffd23f" stroke="#1f2a44" stroke-width=".4">${boxSvg}</g>
<g stroke="#1f2a44" stroke-width=".6">${rivals.map((p, i) => `<circle cx="${X(p)}" cy="${Y(p)}" r="2.6" fill="${cols[i]}"/>`).join('')}</g>
<rect x="${X(st) - 10}" y="${Y(st) - 1.5}" width="20" height="3" fill="#fff" transform="rotate(${Math.atan2(-st.rz, -st.rx) * 180 / Math.PI} ${X(st)} ${Y(st)})"/>
<g paint-order="stroke" stroke="#1f2a44" stroke-width="3" text-anchor="middle">
${label(pinches[0]![0] + 20, -24, 'PINCH A', '#ffd23f')}${label(pinches[1]![0] + 20, -28, 'PINCH B', '#ffd23f')}${label(pinches[2]![0] + 20, -26, 'PINCH C', '#ffd23f')}
${label(startOf[9]! + lens[9]! / tot * path.length / 2, 32, 'HAIRPIN')}${label(def.startAt * path.length - 6, -30, 'START ▲')}
${label(mid(1), -30, 'wall sweeper')}${label(mid(3), -30, 'wall sweeper')}${label(mid(13) - 5, -45, 'wall sweeper')}
</g>
<text x="${minX + 8}" y="${minY + 16}" font-size="15" fill="#ffd23f" paint-order="stroke" stroke="#1f2a44" stroke-width="3">SCRAPYARD · ${path.length.toFixed(0)} m</text>
<text x="${minX + 8}" y="${minY + 29}" font-size="8" fill="#fff" paint-order="stroke" stroke="#1f2a44" stroke-width="2.5">● tyre walls at pinch points (12 m)  ◆ boost boxes  ● 8 CPU karts at GO</text>
</svg>`;
mkdirSync('scripts/out', { recursive: true });
writeFileSync('scripts/out/scrapyard-plan.svg', svg);
console.log('min radius', Math.min(...path.samples.map((p) => 1 / Math.max(1e-6, Math.abs(p.curvature)))).toFixed(1));
// outline for the board mockup, fitted to a 579 box like the daily map
{
  const W = 579, m = 60;
  const bx = Math.max(...xs) - Math.min(...xs), by = Math.max(...ys) - Math.min(...ys);
  const k = (W - 2 * m) / Math.max(bx, by);
  const ox = (W - bx * k) / 2 - Math.min(...xs) * k, oy = (W - by * k) / 2 - Math.min(...ys) * k;
  const d = path.samples.map((p, i) => `${i ? 'L' : 'M'}${(X(p) * k + ox).toFixed(1)},${(Y(p) * k + oy).toFixed(1)}`).join('') + 'Z';
  const s0 = path.frameAt(def.startAt * path.length);
  writeFileSync('scripts/out/scrapyard-outline.json', JSON.stringify({ d, start: [X(s0) * k + ox, Y(s0) * k + oy] }));
}
