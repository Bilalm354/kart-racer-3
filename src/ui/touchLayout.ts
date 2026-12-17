/**
 * Where the touch controls go, from the screen size. Pure maths (tested in Node), applied
 * to #touch as CSS variables by `wireTouchLayout`.
 *
 * Sizes scale with the screen's short side. DRIFT sits in the bottom-right corner, BOOST on
 * the arc a right thumb sweeps around it (left of DRIFT, raised just enough to clear the
 * stick, and the speedometer when the phone is on its side), LOOK BACK above BOOST and the
 * optional BRAKE above DRIFT. No button ever overlaps the stick, and the steering zone stops
 * short of the buttons where it can.
 */

export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Circle { x: number; y: number; r: number }
export interface TouchLayout {
  stick: Circle;
  drift: Circle;
  boost: Circle;
  look: Circle;
  brake: Circle;
  /** steering zone, in screen px */
  zone: { top: number; right: number };
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** gap kept between any two controls, px */
export const TOUCH_GAP = 14;
/** half the speedometer's width: on a phone on its side it sits at the bottom centre */
export const SPEEDO_HALF = 90;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function touchLayout(w: number, h: number, safe: Insets = NO_INSETS): TouchLayout {
  // short upright screens (an SE in Safari) scale by height too, so the arc still fits
  const s = w > h ? h : Math.min(w, h * 0.62);
  const land = w > h;
  const drift = clamp(s * (land ? 0.34 : 0.31), 96, 150) / 2;
  const boost = clamp(s * (land ? 0.28 : 0.26), 80, 124) / 2;
  const look = clamp(s * (land ? 0.17 : 0.16), 54, 76) / 2;
  const brake = clamp(s * 0.2, 64, 90) / 2;
  const stick = clamp(s * (land ? 0.46 : 0.4), 140, 200) / 2;
  const m = Math.round(s * 0.05) + 4;

  // the stick rests low on the left (the zone starts 30% down the screen)
  const zoneTop = h * 0.3;
  const stickC: Circle = {
    x: safe.left + 26 + stick,
    y: zoneTop + Math.min((h - zoneTop) * 0.72, h - zoneTop - stick - 26 - safe.bottom),
    r: stick,
  };

  const driftC: Circle = { x: w - safe.right - m - drift, y: h - safe.bottom - m - drift - 6, r: drift };
  const hud = hudAreas(w, h, safe);
  const fits = (c: Circle) =>
    c.x - c.r >= safe.left && c.x + c.r <= w - safe.right && c.y - c.r >= 0 && c.y + c.r <= h - safe.bottom &&
    hud.every((r) => !hits(c, r));
  const apart = (a: Circle, b: Circle) => Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r + TOUCH_GAP - 0.01;
  const onArc = (r: number, d: number): Circle => {
    const rad = (d * Math.PI) / 180;
    const reach = drift + TOUCH_GAP + 1 + r;
    return { x: driftC.x + reach * Math.cos(rad), y: driftC.y - reach * Math.sin(rad), r };
  };
  // LOOK BACK above BOOST, nudged right (toward the edge) if that's where there's room
  const lookOver = (c: Circle): Circle => {
    const y = c.y - c.r - TOUCH_GAP - 1 - look;
    const maxX = w - safe.right - look - 4;
    for (let x = c.x; x <= maxX; x += 2) if (fits({ x, y, r: look })) return { x, y, r: look };
    return { x: c.x, y, r: look };
  };
  // BOOST as low on the arc as it goes while it, and LOOK BACK above it, clear the stick and the HUD
  let deg = land ? 175 : 170;
  const ok = (d: number) => {
    const bc = onArc(boost, d), lc = lookOver(bc);
    return fits(bc) && fits(lc) && apart(bc, stickC) && apart(lc, stickC);
  };
  while (deg > 95 && !ok(deg)) deg -= 1;
  const boostC = onArc(boost, deg);
  const lookC = lookOver(boostC);
  // BRAKE (on by default, Settings can hide it): the free spot nearest DRIFT
  let brakeC: Circle = { x: driftC.x, y: driftC.y - drift - TOUCH_GAP - brake, r: brake };
  let best = Infinity;
  for (let y = brake; y <= h - brake; y += 4)
    for (let x = w / 2; x <= w - brake; x += 4) {
      const c = { x, y, r: brake };
      const d = Math.hypot(x - driftC.x, y - driftC.y);
      if (d < best && fits(c) && [driftC, boostC, lookC, stickC].every((o) => apart(c, o))) {
        best = d;
        brakeC = c;
      }
    }

  // the steering zone ends a gap short of the leftmost button, but always holds the whole stick
  // (buttons sit above it, so a tap on one never steers)
  const left = Math.min(...[driftC, boostC, lookC, brakeC].map((c) => c.x - c.r));
  return {
    stick: stickC,
    drift: driftC,
    boost: boostC,
    look: lookC,
    brake: brakeC,
    zone: { top: zoneTop, right: Math.max(stickC.x + stickC.r + TOUCH_GAP, Math.min(w / 2, left - TOUCH_GAP)) },
  };
}

export interface Rect { left: number; top: number; right: number; bottom: number }

/**
 * Screen areas the race HUD uses (style.css): the top bar, the place and gaps under its
 * right end, the track map, the speedometer (bottom centre on its side, under the top bar upright), the
 * toast on its side, and your own kart upright.
 */
export function hudAreas(w: number, h: number, safe: Insets = NO_INSETS): Rect[] {
  const areas: Rect[] = [
    { left: 0, top: 0, right: w, bottom: safe.top + 64 },
    { left: w - safe.right - 130, top: 0, right: w, bottom: safe.top + 160 },
  ];
  // the track map (.track-map): top centre on its side, under the lap times upright
  if (w > h) {
    const m = clamp(h * 0.25, 96, 168);
    areas.push({ left: w / 2 - m / 2, top: 0, right: w / 2 + m / 2, bottom: safe.top + 10 + m });
  } else {
    const m = Math.min(w * 0.27, 150, w / 2 - 82);
    areas.push({ left: 0, top: 0, right: safe.left + 12 + m, bottom: safe.top + 92 + m });
  }
  if (w > h) {
    areas.push({ left: w / 2 - SPEEDO_HALF, top: h - safe.bottom - 100, right: w / 2 + SPEEDO_HALF, bottom: h });
    // the toast ("Boost ready! Tap BOOST", #toast): on its side it sits left, under the lap
    areas.push({ left: safe.left, top: h * 0.22 - 4, right: safe.left + 20 + 300, bottom: h * 0.22 + 44 });
  } else {
    areas.push({ left: w / 2 - SPEEDO_HALF, top: safe.top + 160, right: w / 2 + SPEEDO_HALF, bottom: safe.top + 252 });
    // your own kart, in the middle of the road
    areas.push({ left: w / 2 - 48, top: h * 0.45, right: w / 2 + 48, bottom: h * 0.63 });
  }
  return areas;
}

/** Does a circle touch a rectangle? */
export function hits(c: Circle, r: Rect) {
  const dx = Math.max(r.left - c.x, 0, c.x - r.right);
  const dy = Math.max(r.top - c.y, 0, c.y - r.bottom);
  return Math.hypot(dx, dy) < c.r;
}

/** Safe-area insets as px, read from a probe padded with env(). */
function readInsets(): Insets {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const px = (v: string) => parseFloat(v) || 0;
  const out = { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
  probe.remove();
  return out;
}

/** Lay out #touch now and on every resize; `onStick` gets the stick's diameter. */
export function wireTouchLayout(root: HTMLElement, onStick: (size: number) => void) {
  const apply = () => {
    const r = root.getBoundingClientRect();
    const w = r.width || window.innerWidth;
    const h = r.height || window.innerHeight;
    const l = touchLayout(w, h, readInsets());
    const set = (k: string, v: number) => root.style.setProperty(k, `${Math.round(v)}px`);
    set('--zone-top', l.zone.top);
    set('--zone-w', l.zone.right);
    set('--stick', l.stick.r * 2);
    set('--stick-x', l.stick.x);
    set('--stick-y', l.stick.y - l.zone.top);
    for (const k of ['drift', 'boost', 'look', 'brake'] as const) {
      const c = l[k];
      set(`--${k}-size`, c.r * 2);
      set(`--${k}-x`, c.x - c.r);
      set(`--${k}-y`, c.y - c.r);
    }
    onStick(l.stick.r * 2);
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
}
