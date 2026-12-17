// controls drawn as HTML; pos = {stick:[cx,cy,d], back:[cx,cy,d], boost:[cx,cy,d], drift:[cx,cy,d]}
const I = {
  drift: '<svg viewBox="0 0 24 24" width="S" height="S"><path d="M5 19c0-7 5-12 13-12"/><path d="M14 3l4 4-4 4"/><path d="M2.5 14.5l-1 .5M4 10l-1.5-.8"/></svg>',
  boost: '<svg viewBox="0 0 24 24" width="S" height="S"><path d="M5 5l6 7-6 7M12 5l6 7-6 7"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="S" height="S"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
};
const ic = (k, s) => I[k].replace(/S/g, s);
const pips = (c, f = 'transparent') => `<div style="display:flex;gap:5px;margin-top:4px">${[0,1,2].map(() => `<i style="width:8px;height:8px;transform:rotate(45deg);border:2px solid ${c};background:${f};border-radius:2px"></i>`).join('')}</div>`;
const C = ([cx, cy, d], extra = '') => `left:${cx - d / 2}px;top:${cy - d / 2}px;width:${d}px;height:${d}px;${extra}`;
const btn = (p, style, inner) => `<div class="mb" style="${C(p)};${style}">${inner}</div>`;
const lbl = (t, s = 11) => `<span style="font-size:${s}px">${t}</span>`;
const chev = (d, stroke, w = 3.5) => `<svg viewBox="0 0 ${d} ${d}" width="${d}" height="${d}" style="position:absolute;inset:0;stroke:${stroke};stroke-width:${w};fill:none;stroke-linecap:round;stroke-linejoin:round"><path d="M${d*0.17} ${d*0.42}l-${d*0.08} ${d*0.08} ${d*0.08} ${d*0.08}M${d*0.83} ${d*0.42}l${d*0.08} ${d*0.08}-${d*0.08} ${d*0.08}"/></svg>`;

export const STYLES = {
  today(p) {
    const [sx, sy, sd] = p.stick; const k = sd * 0.44;
    return btn(p.stick, 'background:rgba(255,255,255,.12);box-shadow:inset 0 0 0 3px rgba(255,255,255,.45)', '') +
      btn([sx, sy, k], 'background:#e8eaf0;box-shadow:0 4px 0 rgba(31,42,68,.45)', '') +
      btn(p.back, 'background:#2b3656;color:#fff;font-size:10px', 'LOOK<br>BACK') +
      btn(p.boost, 'background:rgba(200,205,215,.45);color:rgba(255,255,255,.75);font-size:15px', 'BOOST' + pips('rgba(255,255,255,.6)')) +
      btn(p.drift, 'background:#ffd23f;color:#1f2a44;box-shadow:0 7px 0 #d69e00;font-size:19px', 'DRIFT');
  },
  sticker(p) {
    const [sx, sy, sd] = p.stick; const k = sd * 0.44;
    const b = 'border:4px solid #fff;box-shadow:0 5px 0 #1f2a44';
    return btn(p.stick, `background:rgba(31,42,68,.35);border:4px solid rgba(255,255,255,.9);box-shadow:0 5px 0 rgba(31,42,68,.6)`, chev(sd - 8, '#fff')) +
      btn([sx, sy, k], `background:#ffd23f;${b}`, '') +
      btn(p.back, `background:#46b4ff;color:#fff;${b}`, ic('back', 22)) +
      btn(p.boost, `background:#ff5fb8;color:#fff;${b}`, ic('boost', 28) + lbl('BOOST', 12) + pips('#fff')) +
      btn(p.drift, `background:#ffd23f;color:#1f2a44;${b.replace('5px', '6px')}`, ic('drift', 40) + lbl('DRIFT', 16));
  },
  arcade(p) {
    const [sx, sy, sd] = p.stick; const k = sd * 0.42;
    const ring = (c, w = 4) => `background:rgba(31,42,68,.18);box-shadow:inset 0 0 0 ${w}px ${c},0 3px 0 rgba(31,42,68,.5);color:${c};text-shadow:0 2px 0 #1f2a44;font-style:italic`;
    return btn(p.stick, ring('rgba(255,255,255,.85)', 3), chev(sd, '#fff')) +
      btn([sx, sy, k], ring('#fff', 5), '') +
      btn(p.back, ring('#fff', 3), ic('back', 22)) +
      btn(p.boost, ring('#ff7ad9'), lbl('BOOST', 15) + pips('#ff7ad9')) +
      btn(p.drift, ring('#ffd23f', 6), lbl('DRIFT', 22));
  },
  light(p) {
    const [sx, sy, sd] = p.stick; const k = sd * 0.44;
    const g = 'background:rgba(255,255,255,.55);backdrop-filter:blur(8px);color:#1f2a44;box-shadow:0 4px 14px rgba(31,42,68,.25)';
    return btn(p.stick, g.replace('.55', '.3'), chev(sd, 'rgba(31,42,68,.6)')) +
      btn([sx, sy, k], 'background:#fff;box-shadow:0 4px 10px rgba(31,42,68,.35)', '') +
      btn(p.back, g, ic('back', 22)) +
      btn(p.boost, g, `<span style="color:#e0389c">${ic('boost', 28)}</span>` + lbl('BOOST', 12) + pips('#e0389c')) +
      btn(p.drift, 'background:#ffd23f;color:#1f2a44;box-shadow:0 4px 14px rgba(31,42,68,.3)', ic('drift', 40) + lbl('DRIFT', 16));
  },
  pads(p) {
    // two matching dark pads like the halves of a controller
    const [sx, sy, sd] = p.stick; const k = sd * 0.44;
    const pad = 'background:rgba(31,42,68,.55);border-radius:999px;box-shadow:inset 0 0 0 2px rgba(255,255,255,.18)';
    const flat = (bg, c, sh) => `background:${bg};color:${c};box-shadow:0 5px 0 ${sh}`;
    const capsule = (a, b) => { // a vertical capsule around two circles
      const w = Math.max(a[2], b[2]) + 20, cx = (a[0] + b[0]) / 2;
      const top = Math.min(a[1] - a[2] / 2, b[1] - b[2] / 2) - 10, bot = Math.max(a[1] + a[2] / 2, b[1] + b[2] / 2) + 10;
      return `<div class="mb" style="left:${cx - w / 2}px;top:${top}px;width:${w}px;height:${bot - top}px;${pad}"></div>`;
    };
    return capsule(p.back, p.stick) + capsule(p.boost, p.drift) +
      btn(p.stick, 'background:rgba(255,255,255,.08)', chev(sd, 'rgba(255,255,255,.7)')) +
      btn([sx, sy, k], flat('#fff', '#1f2a44', '#9aa3b8'), '') +
      btn(p.back, flat('#46b4ff', '#fff', '#2a7fc0'), ic('back', 22)) +
      btn(p.boost, flat('#ff5fb8', '#fff', '#b8327f'), ic('boost', 28) + lbl('BOOST', 12) + pips('#fff')) +
      btn(p.drift, flat('#ffd23f', '#1f2a44', '#d69e00'), ic('drift', 40) + lbl('DRIFT', 16));
  },
};
const todayBtns = (p) => STYLES.today(p).split('<div class="mb"').slice(3).map((x) => '<div class="mb"' + x).join('');
const knob = ([sx, sy], d, style, inner = '') => btn([sx, sy, d], style, inner);
STYLES.j_slider = (p) => {
  const [sx, sy] = p.stick;
  return `<div class="mb" style="left:${sx - 66}px;top:${sy - 28}px;width:132px;height:56px;border-radius:999px;background:rgba(31,42,68,.45);box-shadow:inset 0 0 0 3px rgba(255,255,255,.55)">${'<svg viewBox="0 0 132 56" width="132" height="56" style="position:absolute;inset:0;stroke:rgba(255,255,255,.75);stroke-width:3.5;fill:none;stroke-linecap:round;stroke-linejoin:round"><path d="M20 18l-9 10 9 10M112 18l9 10-9 10"/></svg>'}</div>` +
    knob([sx, sy], 50, 'background:#ffd23f;box-shadow:0 4px 0 #d69e00') + todayBtns(p);
};
STYLES.j_toy = (p) => {
  const [sx, sy, sd] = p.stick;
  return btn(p.stick, 'background:rgba(31,42,68,.45);box-shadow:inset 0 0 0 3px rgba(255,255,255,.5)', chev(sd, '#ffd23f', 4)) +
    knob([sx, sy - 3], sd * 0.46, 'background:#ffd23f;box-shadow:0 6px 0 #d69e00') + todayBtns(p);
};
STYLES.j_puck = (p) => {
  const [sx, sy, sd] = p.stick; const k = sd * 0.42;
  return btn(p.stick, 'background:radial-gradient(rgba(31,42,68,.25),rgba(31,42,68,.55))', chev(sd, 'rgba(255,255,255,.6)', 3)) +
    knob([sx, sy - 2], k, 'background:#2b3656;box-shadow:inset 0 0 0 4px #fff,0 4px 0 rgba(13,19,36,.7)', '<svg viewBox="0 0 24 24" width="22" height="22" style="stroke:rgba(255,255,255,.7)"><path d="M8 7v10M12 7v10M16 7v10"/></svg>') + todayBtns(p);
};
STYLES.j_wheel = (p) => {
  const [sx, sy, sd] = p.stick;
  const wheel = `<svg viewBox="0 0 64 64" width="${sd * 0.56}" height="${sd * 0.56}" style="stroke:#1f2a44;stroke-width:0;transform:rotate(-14deg)"><circle cx="32" cy="32" r="28" fill="#ffd23f" stroke="#1f2a44" stroke-width="3"/><circle cx="32" cy="32" r="17" fill="rgba(31,42,68,.55)"/><path d="M15 32h34M32 32v17" stroke="#ffd23f" stroke-width="7" stroke-linecap="round"/><circle cx="32" cy="32" r="6" fill="#1f2a44"/></svg>`;
  return btn(p.stick, 'background:rgba(31,42,68,.35);box-shadow:inset 0 0 0 3px rgba(255,255,255,.45)', chev(sd, 'rgba(255,255,255,.7)', 3)) +
    `<div class="mb" style="left:${sx - sd * 0.28}px;top:${sy - sd * 0.28}px;width:${sd * 0.56}px;height:${sd * 0.56}px;filter:drop-shadow(0 4px 0 rgba(13,19,36,.6))">${wheel}</div>` + todayBtns(p);
};
