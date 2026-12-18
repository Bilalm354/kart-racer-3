/**
 * Where the touch controls go, from the screen size. Pure maths (tested in Node), applied
 * to #touch as CSS variables by `wireTouchLayout`.
 *
 * Sizes scale with the screen's short side. BOOST sits in the bottom-right corner and the
 * optional BRAKE in the nearest free spot. Upright the stick sits high on the left and the right
 * thumb has one arc: DRIFT high by the edge (the stick's height), BOOST below and in, a small
 * LOOK BACK below and in again. On its side DRIFT sits on the arc left of BOOST (raised just
 * enough to clear the stick and the speedometer) with LOOK BACK above it, the stick low on the left.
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
/** upright: room kept over BOOST for the TAP! bubble (style.css .item-tip), px */
export const BUBBLE_W = 64;
export const BUBBLE_H = 38;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function touchLayout(w: number, h: number, safe: Insets = NO_INSETS): TouchLayout {
  // short upright screens (an SE in Safari) scale by height too, so the arc still fits
  const s = w > h ? h : Math.min(w, h * 0.62);
  const land = w > h;
  // upright DRIFT, BOOST and a small LOOK BACK share one arc, so they're a little smaller there
  const pad = clamp(s * 0.35, 104, 150) / 2;
  const drift = land ? clamp(s * 0.34, 96, 150) / 2 : clamp(s * 0.3, 96, 132) / 2;
  const boost = land ? clamp(s * 0.28, 80, 124) / 2 : clamp(s * 0.23, 80, 108) / 2;
  const look = land ? clamp(s * 0.17, 54, 76) / 2 : clamp(s * 0.13, 48, 60) / 2;
  // small: on by default now, so it mustn't crowd the right thumb
  const brake = clamp(s * 0.17, 58, 76) / 2;
  const stick = land ? clamp(s * 0.46, 140, 200) / 2 : pad;
  const m = Math.round(s * 0.05) + 4;

  const zoneTop = h * 0.3;
  const hud = hudAreas(w, h, safe);
  const fits = (c: Circle) =>
    c.x - c.r >= safe.left && c.x + c.r <= w - safe.right && c.y - c.r >= 0 && c.y + c.r <= h - safe.bottom &&
    hud.every((r) => !hits(c, r));
  const apart = (a: Circle, b: Circle) => Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r + TOUCH_GAP - 0.01;

  let stickC: Circle;
  let driftC: Circle;
  let boostC: Circle;
  let lookC: Circle;
  if (land) {
    // BOOST in the corner, DRIFT on the arc a right thumb sweeps around it (as low as it goes while it,
    // and LOOK BACK above it, clear the stick and the HUD); the stick rests low on the left. The
    // smallest screens (an SE on its side) have no room for the big DRIFT on the arc: DRIFT keeps the
    // corner there and BOOST takes the arc
    stickC = { x: safe.left + 26 + stick, y: zoneTop + Math.min((h - zoneTop) * 0.72, h - zoneTop - stick - 26 - safe.bottom), r: stick };
    // LOOK BACK above the arc button, nudged right (toward the edge) if that's where there's room
    const lookOver = (c: Circle): Circle => {
      const y = c.y - c.r - TOUCH_GAP - 1 - look;
      const maxX = w - safe.right - look - 4;
      for (let x = c.x; x <= maxX; x += 2) if (fits({ x, y, r: look })) return { x, y, r: look };
      return { x: c.x, y, r: look };
    };
    const side = (cornerR: number, arcR: number) => {
      const corner: Circle = { x: w - safe.right - m - cornerR, y: h - safe.bottom - m - cornerR - 6, r: cornerR };
      const onArc = (d: number): Circle => {
        const rad = (d * Math.PI) / 180;
        const reach = cornerR + TOUCH_GAP + 1 + arcR;
        return { x: corner.x + reach * Math.cos(rad), y: corner.y - reach * Math.sin(rad), r: arcR };
      };
      for (let deg = 175; deg > 95; deg -= 1) {
        const arc = onArc(deg), lc = lookOver(arc);
        if (fits(arc) && fits(lc) && apart(arc, stickC) && apart(lc, stickC)) return { corner, arc, look: lc, ok: true };
      }
      const arc = onArc(95);
      return { corner, arc, look: lookOver(arc), ok: false };
    };
    const main = side(boost, drift);
    if (main.ok) {
      boostC = main.corner;
      driftC = main.arc;
      lookC = main.look;
    } else {
      const alt = side(drift, boost);
      driftC = alt.corner;
      boostC = alt.arc;
      lookC = alt.look;
    }
  } else {
    // upright: the stick high on the left; on the right one arc along the sweep of a thumb pivoting
    // at the bottom corner: DRIFT high and out by the edge (the stick's height), BOOST below and in,
    // a small LOOK BACK below and in again, at the bottom. Each sits as low as it can; DRIFT also
    // keeps clear of the TAP! bubble over BOOST. Short screens straighten the arc, then move it out,
    // then let the bubble touch DRIFT
    const bubble = (b: Circle): Rect => ({ left: b.x - BUBBLE_W / 2, top: b.y - b.r - BUBBLE_H, right: b.x + BUBBLE_W / 2, bottom: b.y });
    const yl = h - safe.bottom - m - look;
    const place = (dx: number, i: number, clear: boolean) => {
      const dX = w - safe.right - i - drift;
      const bX = dX - dx;
      const l: Circle = { x: bX - dx, y: yl, r: look };
      let by = Math.min(h - safe.bottom - m - boost - 6, yl);
      while (!apart({ x: bX, y: by, r: boost }, l)) by -= 1;
      const b: Circle = { x: bX, y: by, r: boost };
      let y = by - TOUCH_GAP;
      while (!(apart({ x: dX, y, r: drift }, b) && (!clear || !hits({ x: dX, y, r: drift }, bubble(b))))) y -= 1;
      const d: Circle = { x: dX, y, r: drift };
      const st: Circle = { x: safe.left + i + stick, y, r: stick };
      return { b, l, d, st };
    };
    const shift = Math.round(boost * 1.5);
    let p = place(shift, m, true);
    search: for (const clear of [true, false])
      for (let dx = shift; dx >= 0; dx -= 2)
        for (let i = m; i >= 4; i -= 1) {
          const q = place(dx, i, clear);
          if ([q.b, q.l, q.d, q.st].every(fits) && apart(q.l, q.st) && apart(q.b, q.st)) {
            p = q;
            break search;
          }
        }
    stickC = p.st;
    driftC = p.d;
    boostC = p.b;
    lookC = p.l;
  }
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

  // the steering zone ends a gap short of the leftmost right-hand button, but always holds the whole
  // stick (buttons sit above it, so a tap on one never steers)
  const right = [driftC, boostC, lookC, brakeC];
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

/** Upright: the whole map's and the satnav's size, px (style.css `--map`). */
export const mapSize = (w: number) => Math.min(w * 0.28, 124);
/** On its side and on desktop: each map's size (style.css): the satnav top centre, the whole map top left. */
export const sideMapSize = (h: number) => clamp(h * 0.23, 76, 160);
/** On its side: the whole map's left edge, beside the lap and time (style.css `.track-map`). */
export const SIDE_MAP_LEFT = 150;
/** Upright: how far down the maps' row starts, under the lap times (style.css). */
export const MAP_TOP = 92;
/** Upright: half the width and the bottom of the centre column (place, speed, boosts, gaps). */
export const CENTRE_HALF = 95;
export const CENTRE_BOTTOM = 300;
/** Upright: the gaps under the whole map (two rows, ".hud-gaps"): height and widest, px. */
export const GAPS_H = 56;
export const GAPS_W = 130;

/**
 * Screen areas the race HUD uses (style.css). On its side: the top bar, the place and gaps
 * under its right end, the satnav at the top centre, the whole map top left, the speedometer at
 * the bottom centre and the toast. Upright: the top bar, the satnav (left) and whole map (right)
 * under it (the gaps under the map), the centre column between them (place, speed, boosts),
 * and your own kart.
 */
export function hudAreas(w: number, h: number, safe: Insets = NO_INSETS): Rect[] {
  const areas: Rect[] = [{ left: 0, top: 0, right: w, bottom: safe.top + 64 }];
  if (w > h) {
    areas.push({ left: w - safe.right - 130, top: 0, right: w, bottom: safe.top + 160 });
    // the satnav top centre, the whole map top left beside the lap (.satnav, .track-map)
    const m = sideMapSize(h);
    areas.push({ left: w / 2 - m / 2 - 4, top: 0, right: w / 2 + m / 2 + 4, bottom: safe.top + 10 + m });
    areas.push({ left: 0, top: 0, right: safe.left + SIDE_MAP_LEFT + m + 4, bottom: safe.top + 10 + m });
    areas.push({ left: w / 2 - SPEEDO_HALF, top: h - safe.bottom - 100, right: w / 2 + SPEEDO_HALF, bottom: h });
    // the toast ("Boost ready! Tap BOOST", #toast): on its side it sits left under the lap, over the
    // whole map's lower half for the second it shows (below the map there's no room above the stick)
    areas.push({ left: safe.left, top: h * 0.22 - 4, right: safe.left + 20 + TOAST_W, bottom: h * 0.22 + 50 });
  } else {
    const m = mapSize(w);
    const bottom = safe.top + MAP_TOP + m;
    areas.push({ left: 0, top: 0, right: safe.left + 12 + m, bottom });
    // the whole map, with the gaps to the karts either side under it
    areas.push({ left: Math.min(w - safe.right - 12 - m, w - safe.right - 12 - GAPS_W), top: 0, right: w, bottom: bottom + GAPS_H });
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
