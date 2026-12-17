import { readFileSync, writeFileSync } from 'fs';
const d = JSON.parse(readFileSync('t3/data.json'));
const img = (f) => 'data:image/png;base64,' + readFileSync('t3/' + f).toString('base64');
const S = d.samples; const L = d.length;
const me = d.karts[0];
const rivals = d.karts.slice(1);
const colors = ['#8b5cf6', '#22c55e', '#3b82f6'];
// tight corners
const tight = S.filter((p) => Math.abs(p[2]) > 1 / 25);
// nearest sample to me
let mi = 0, md = 1e9; S.forEach((p, i) => { const q = (p[0]-me.x)**2 + (p[1]-me.z)**2; if (q < md) { md = q; mi = i; } });
const myS = S[mi][3];
// next tight corner span ahead within 300 m
const spans = []; let open = null;
S.forEach((p) => { if (Math.abs(p[2]) > 1/25) { if (open && p[3]-open.e <= 12) open.e = p[3]; else spans.push(open = { s: p[3], e: p[3] }); } });
let nxt = null, best = 1e9; for (const c of spans) { let dd = c.s - myS; if (dd < -(c.e - c.s)) dd += L; if (dd < best && dd <= 300) { best = dd; nxt = c; } }
const cornerPts = nxt ? S.filter((p) => (p[3] >= nxt.s && p[3] <= nxt.e)) : [];
const startI = Math.round(d.startAt * S.length) % S.length;

function headingUp(p) { // -> map metres, x right, y down
  const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -Math.cos(me.yaw), rz = Math.sin(me.yaw);
  const dx = p[0]-me.x, dz = p[1]-me.z; return [dx*rx + dz*rz, -(dx*fx + dz*fz)];
}
function northUp(p) { return [-(p[0]-me.x), -(p[1]-me.z)]; }
const pathD = (pts, f, k, ox, oy) => pts.map((p, i) => { const [x, y] = f(p); return `${i ? 'L' : 'M'}${(ox + x*k).toFixed(1)},${(oy + y*k).toFixed(1)}`; }).join('');
const arrow = (x, y, deg, a) => `<path transform="translate(${x} ${y}) rotate(${deg})" d="M0,${-a*1.3}L${a},${a}L0,${a*0.45}L${-a},${a}Z" fill="#ffd23f" stroke="#1f2a44" stroke-width="2.5" stroke-linejoin="round"/>`;

// A: today (whole track north up)
function today(size) {
  const xs = S.map((p) => -p[0]), zs = S.map((p) => -p[1]);
  const minX = Math.min(...xs), minZ = Math.min(...zs), w = Math.max(...xs)-minX, h = Math.max(...zs)-minZ, sz = Math.max(w,h);
  const k = size*0.82/sz, ox = (size - w*k)/2 - minX*k, oy = (size - h*k)/2 - minZ*k;
  const f = (p) => [-p[0], -p[1]];
  const pts = S.filter((_, i) => i % 3 === 0);
  const dd = pathD(pts, f, k, ox, oy) + 'Z';
  let s = `<path d="${dd}" fill="none" stroke="rgba(31,42,68,.85)" stroke-width="${size/13*0.82}" stroke-linejoin="round"/><path d="${dd}" fill="none" stroke="#fff" stroke-width="${size/42*0.82}" stroke-linejoin="round"/>`;
  if (cornerPts.length) s += `<path d="${pathD(cornerPts, f, k, ox, oy)}" fill="none" stroke="#ff5a5f" stroke-width="${size/26*.82}" stroke-linecap="round"/>`;
  rivals.forEach((r, i) => { s += `<circle cx="${ox - r.x*k}" cy="${oy - r.z*k}" r="5" fill="${colors[i]}" stroke="#fff" stroke-width="1.5"/>`; });
  const deg = Math.atan2(-Math.cos(me.yaw), -Math.sin(me.yaw)) * 180 / Math.PI + 90;
  s += arrow(ox - me.x*k, oy - me.z*k, deg, 7);
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${s}</svg>`;
}

// follow map: f maps world->metres around kart; kart drawn at (cx, cy)
function follow(size, metres, f, cx, cy, round, deg = 0) {
  const k = size / metres;
  const near = S.filter((p, i) => i % 2 === 0);
  const dd = pathD(near, f, k, cx, cy) + 'Z';
  const roadW = Math.max(d.width * k * 1.15, 9);
  let s = `<defs><clipPath id="c${size}${metres}${round}"><${round ? `circle cx="${size/2}" cy="${size/2}" r="${size/2-2}"` : `rect x="0" y="0" width="${size}" height="${size}" rx="18"`}/></clipPath></defs><g clip-path="url(#c${size}${metres}${round})">`;
  s += `<path d="${dd}" fill="none" stroke="rgba(31,42,68,.9)" stroke-width="${roadW + 7}" stroke-linejoin="round"/>`;
  s += `<path d="${dd}" fill="none" stroke="#f4f6fb" stroke-width="${roadW}" stroke-linejoin="round"/>`;
  if (cornerPts.length) s += `<path d="${pathD(cornerPts, f, k, cx, cy)}" fill="none" stroke="#ff5a5f" stroke-width="${roadW}" stroke-linecap="round"/>`;
  // start line
  const sp = S[startI], sp2 = S[(startI+1)%S.length];
  const tx = sp2[0]-sp[0], tz = sp2[1]-sp[1], tl = Math.hypot(tx,tz); const nx = -tz/tl*d.width*0.6, nz = tx/tl*d.width*0.6;
  const [a1,b1] = f([sp[0]+nx, sp[1]+nz]); const [a2,b2] = f([sp[0]-nx, sp[1]-nz]);
  s += `<line x1="${cx+a1*k}" y1="${cy+b1*k}" x2="${cx+a2*k}" y2="${cy+b2*k}" stroke="#1f2a44" stroke-width="5" stroke-dasharray="3 3"/>`;
  rivals.forEach((r, i) => {
    let [x, y] = f([r.x, r.z]); x = cx + x*k; y = cy + y*k;
    const inside = round ? Math.hypot(x-size/2, y-size/2) < size/2 - 10 : (x > 8 && x < size-8 && y > 8 && y < size-8);
    if (inside) s += `<circle cx="${x}" cy="${y}" r="6.5" fill="${colors[i]}" stroke="#fff" stroke-width="2"/>`;
    else { // edge pip pointing at them
      const ang = Math.atan2(y - size/2, x - size/2); const R = size/2 - 9;
      const ex = size/2 + Math.cos(ang)*R, ey = size/2 + Math.sin(ang)*R;
      s += `<path transform="translate(${ex} ${ey}) rotate(${ang*180/Math.PI})" d="M7,0L-5,6L-5,-6Z" fill="${colors[i]}" stroke="#fff" stroke-width="1.5"/>`;
    }
  });
  s += arrow(cx, cy, deg, 9) + '</g>';
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${s}</svg>`;
}
export { follow, today, headingUp, northUp };
