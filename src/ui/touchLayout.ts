/**
 * Where the touch controls go, from the screen size. Pure maths (tested in Node), applied
 * to #touch as CSS variables by `wireTouchLayout`.
 *
 * Sizes scale with the screen's short side. DRIFT sits in the bottom-right corner, BOOST on
 * the arc a right thumb sweeps around it, and the optional BRAKE in the nearest free spot.
 * Upright the stick on the left (bigger than DRIFT where it fits) is as far from its edge, with a small LOOK BACK
 * straight under it (bottoms lined up with DRIFT's); BOOST sits above DRIFT. On its side BOOST sits left of DRIFT
 * (raised just enough to clear the stick and the speedometer) with LOOK BACK above it.
 * No button ever overlaps the stick, and the steering zone stops short of the right-hand
 * buttons where it can.
 */

export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Circle { x: number; y: number; r: number }
export interface TouchLayout {
  stick: Circle;
  drift: Circle;
  boost: Circle;
  look: Circle;
  brake: Circle;
  /** where BRAKE pops up while you're stuck (with BRAKE off in Settings): a right-thumb spot */
  pop: Circle;
  /** steering zone, in screen px */
  zone: { top: number; right: number };
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** gap kept between any two controls, px */
export const TOUCH_GAP = 14;
/** the toast's widest, on a phone on its side (style.css #toast) */
export const TOAST_W = 240;
/** half the speedometer's width: on a phone on its side it sits at the bottom centre */
export const SPEEDO_HALF = 90;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The stick is the biggest control: it starts large and shrinks (2 px at a time) until everything
 * fits clear of the other buttons and the HUD, never below the old size (DRIFT's, upright).
 */
export function touchLayout(w: number, h: number, safe: Insets = NO_INSETS): TouchLayout {
  const s = w > h ? h : Math.min(w, h * 0.62);
  const land = w > h;
  const big = (land ? clamp(s * 0.56, 170, 240) : clamp(s * 0.46, 130, 190)) / 2;
  const small = (land ? clamp(s * 0.46, 140, 200) : clamp(s * 0.35, 104, 150)) / 2;
  for (let r = big; r > small; r -= 1) {
    const l = layoutWith(w, h, safe, r);
    if (layoutOk(l, w, h, safe)) return l;
  }
  return layoutWith(w, h, safe, small);
}

/** Every control on screen, clear of the HUD and of each other; upright LOOK BACK stays under the stick. */
function layoutOk(l: TouchLayout, w: number, h: number, safe: Insets) {
  const all = [l.stick, l.drift, l.boost, l.look, l.brake];
  const hud = hudAreas(w, h, safe);
  for (let i = 0; i < all.length; i++) {
    const c = all[i]!;
    if (c.x - c.r < safe.left || c.x + c.r > w - safe.right || c.y - c.r < 0 || c.y + c.r > h - safe.bottom) return false;
    if (hud.some((r) => hits(c, r))) return false;
    for (let j = i + 1; j < all.length; j++) {
      const o = all[j]!;
      if (Math.hypot(c.x - o.x, c.y - o.y) < c.r + o.r + TOUCH_GAP - 0.01) return false;
    }
  }
  if (l.zone.top > l.stick.y - l.stick.r) return false;
  return w > h || l.look.x < l.stick.x + l.stick.r / 2;
}

function layoutWith(w: number, h: number, safe: Insets, stick: number): TouchLayout {
  // short upright screens (an SE in Safari) scale by height too, so the arc still fits
  const s = w > h ? h : Math.min(w, h * 0.62);
  const land = w > h;
    const pad = clamp(s * 0.35, 104, 150) / 2;
  const drift = land ? clamp(s * 0.34, 96, 150) / 2 : pad;
  const boost = clamp(s * (land ? 0.28 : 0.26), 80, 124) / 2;
  const look = clamp(s * (land ? 0.17 : 0.16), 54, 76) / 2;
  // small: on by default now, so it mustn't crowd the right thumb
  const brake = clamp(s * 0.17, 58, 76) / 2;
  const m = Math.round(s * 0.05) + 4;

  const zoneTop = h * 0.3;
  const driftC: Circle = { x: w - safe.right - m - drift, y: h - safe.bottom - m - drift - 6, r: drift };
  // on its side the stick rests low on the left (the zone starts 30% down the screen); upright it sits
  // as far from its edge as DRIFT, just above LOOK BACK, which lines its bottom up with DRIFT's (the left
  // thumb drops onto it: you never steer and look back at once)
  const lookUnder: Circle = { x: safe.left + m + stick, y: driftC.y + drift - look, r: look };
  let stickC: Circle = land
    ? { x: safe.left + 26 + stick, y: zoneTop + Math.min((h - zoneTop) * 0.72, h - zoneTop - stick - 26 - safe.bottom), r: stick }
    : { x: lookUnder.x, y: lookUnder.y - look - TOUCH_GAP - 1 - stick, r: stick };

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
  let boostC: Circle;
  let lookC: Circle;
  if (land) {
    // BOOST as low on the arc as it goes while it, and LOOK BACK above it, clear the stick and the HUD
    const ok = (d: number) => {
      const bc = onArc(boost, d), lc = lookOver(bc);
      return fits(bc) && fits(lc) && apart(bc, stickC) && apart(lc, stickC);
    };
    let deg = 175;
    while (deg > 95 && !ok(deg)) deg -= 1;
    boostC = onArc(boost, deg);
    lookC = lookOver(boostC);
  } else {
    // upright: BOOST right above DRIFT, nudged toward the edge (then up) if your kart is in the way
    const over = (y: number): Circle => {
      for (let x = driftC.x; x <= w - safe.right - 4 - boost; x += 2) if (fits({ x, y, r: boost })) return { x, y, r: boost };
      return { x: driftC.x, y, r: boost };
    };
    let y = driftC.y - drift - TOUCH_GAP - 1 - boost;
    let b = over(y);
    while (y > h * 0.3 && !fits(b)) b = over((y -= 4));
    boostC = b;
    // if your kart is in the stick's way, LOOK BACK slides in along the stick's lower edge so the
    // stick can sit lower (never below DRIFT's bottom)
    const reach = look + TOUCH_GAP + 1 + stick;
    lookC = lookUnder;
    for (let dx = 0; dx < stick && !fits(stickC); dx += 2) {
      lookC = { ...lookUnder, x: lookUnder.x + dx };
      stickC = { ...stickC, y: Math.min(lookUnder.y - Math.sqrt(reach * reach - dx * dx), driftC.y + drift - stick) };
    }
  }
  // BRAKE (on by default, Settings can hide it): the free spot nearest DRIFT
  let brakeC: Circle = { x: driftC.x, y: driftC.y - drift - TOUCH_GAP - brake, r: brake };
  let best = Infinity;
  for (let y = brake; y <= h - brake; y += 4)
    for (let x = w * 0.4; x <= w - brake; x += 4) {
      const c = { x, y, r: brake };
      const d = Math.hypot(x - driftC.x, y - driftC.y);
      if (d < best && fits(c) && [driftC, boostC, lookC, stickC].every((o) => apart(c, o))) {
        best = d;
        brakeC = c;
      }
    }

  // the steering zone ends a gap short of the leftmost right-hand button, but always holds the whole
  // stick (buttons sit above it, so a tap on one never steers)
  const right = land ? [driftC, boostC, lookC, brakeC] : [driftC, boostC, brakeC];
  const left = Math.min(...right.map((c) => c.x - c.r));
  return {
    stick: stickC,
    drift: driftC,
    boost: boostC,
    look: lookC,
    brake: brakeC,
    // stuck: on its side BRAKE takes LOOK BACK's place (right thumb); upright LOOK BACK is on the left,
    // so BRAKE pops up in its own spot by DRIFT, where you can hold it and still steer
    pop: land ? { ...lookC, r: look } : brakeC,
    zone: { top: zoneTop, right: Math.max(stickC.x + stickC.r + TOUCH_GAP, Math.min(w / 2, left - TOUCH_GAP)) },
  };
}

export interface Rect { left: number; top: number; right: number; bottom: number }

/** Upright: the track map's size, px (style.css `--map`). */
export const mapSize = (w: number) => Math.min(w * 0.28, 124);
/** On its side and on desktop: the track map's size (style.css). */
export const sideMapSize = (h: number) => clamp(h * 0.23, 76, 160);
/** On its side: the track map's left edge, beside the lap and time (style.css `.track-map`). */
export const SIDE_MAP_LEFT = 150;
/** Half the width of Rampage's clock, top centre (style.css). */
export const CLOCK_HALF = 66;
/** Upright: how far down the map's row starts, under the lap times (style.css). */
export const MAP_TOP = 92;
/** Upright: half the width and the bottom of the centre column (place, speed, boosts, gaps). */
export const CENTRE_HALF = 95;
export const CENTRE_BOTTOM = 300;
/** Upright: top right under the pause button, the gaps to the karts either side, or Rampage's points: height and widest, px. */
export const GAPS_H = 90;
export const GAPS_W = 130;

/**
 * Screen areas the race HUD uses (style.css). On its side: the top bar, the place and gaps
 * under its right end, Rampage's clock at the top centre, the track map top left, the speedometer at
 * the bottom centre and the toast. Upright: the top bar, the track map (left) and the gaps or
 * points (right) under it, the centre column between them (place, speed, boosts),
 * and your own kart.
 */
export function hudAreas(w: number, h: number, safe: Insets = NO_INSETS): Rect[] {
  const areas: Rect[] = [{ left: 0, top: 0, right: w, bottom: safe.top + 64 }];
  if (w > h) {
    areas.push({ left: w - safe.right - 130, top: 0, right: w, bottom: safe.top + 160 });
    // Rampage's clock top centre, the track map top left beside the lap (.track-map)
    const m = sideMapSize(h);
    areas.push({ left: w / 2 - CLOCK_HALF, top: 0, right: w / 2 + CLOCK_HALF, bottom: safe.top + 86 });
    areas.push({ left: 0, top: 0, right: safe.left + SIDE_MAP_LEFT + m + 4, bottom: safe.top + 10 + m });
    areas.push({ left: w / 2 - SPEEDO_HALF, top: h - safe.bottom - 100, right: w / 2 + SPEEDO_HALF, bottom: h });
    // the toast ("Boost ready! Tap BOOST", #toast): on its side it sits left under the lap, over the
    // map's lower half for the second it shows (below the map there's no room above the stick)
    areas.push({ left: safe.left, top: h * 0.22 - 4, right: safe.left + 20 + TOAST_W, bottom: h * 0.22 + 50 });
  } else {
    const m = mapSize(w);
    const bottom = safe.top + MAP_TOP + m;
    areas.push({ left: 0, top: 0, right: safe.left + 12 + m, bottom });
    // the gaps to the karts either side (Rampage: points)
    areas.push({ left: w - safe.right - 12 - GAPS_W, top: 0, right: w, bottom: safe.top + MAP_TOP + GAPS_H });
    // between them: place, speed, boosts, gaps
    areas.push({ left: w / 2 - CENTRE_HALF, top: 0, right: w / 2 + CENTRE_HALF, bottom: safe.top + CENTRE_BOTTOM });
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
    for (const k of ['drift', 'boost', 'look', 'brake', 'pop'] as const) {
      const c = l[k];
      set(`--${k}-size`, c.r * 2);
      set(`--${k}-x`, c.x - c.r);
      set(`--${k}-y`, c.y - c.r);
    }
    root.dataset.pop = w > h ? 'look' : 'brake';
    onStick(l.stick.r * 2);
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
}
