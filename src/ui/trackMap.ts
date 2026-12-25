import type { TrackPath } from '../track/trackPath';

/** Corners tighter than this radius (m) are "tight": the next one shows in red. */
export const TIGHT_RADIUS = 25;
/** How far ahead (m) the next tight corner starts lighting up. */
export const CORNER_LOOKAHEAD = 300;

export interface CornerSpan {
  /** distance along the track where the corner starts and ends (end may pass the length: it wraps) */
  start: number;
  end: number;
}

/**
 * Stretches of track tighter than `radius`, in order. Gaps shorter than
 * `join` metres merge (a hairpin's apex can dip just under the limit), and a
 * corner across the start line comes back as one span.
 */
export function tightCorners(path: TrackPath, radius = TIGHT_RADIUS, join = 12): CornerSpan[] {
  const L = path.length;
  const tight = path.samples.map((p) => Math.abs(p.curvature) > 1 / radius);
  const spans: CornerSpan[] = [];
  let open: CornerSpan | null = null;
  path.samples.forEach((p, i) => {
    if (tight[i]) {
      if (open && p.s - open.end <= join) open.end = p.s;
      else spans.push((open = { start: p.s, end: p.s }));
    }
  });
  // a corner through the start line: join the last span onto the first
  if (spans.length > 1) {
    const first = spans[0]!;
    const last = spans[spans.length - 1]!;
    if (first.start + L - last.end <= join) {
      spans.pop();
      spans[0] = { start: last.start, end: first.end + L };
    }
  }
  return spans;
}

/** The corner you are in, or the next one starting within `lookAhead` metres; -1 for none. */
export function nextCorner(spans: CornerSpan[], s: number, length: number, lookAhead = CORNER_LOOKAHEAD): number {
  let best = -1;
  let bestD = Infinity;
  spans.forEach((c, i) => {
    // inside: s (or s one lap on) between start and end
    for (const t of [s, s + length]) if (t >= c.start && t <= c.end) { best = i; bestD = -1; }
    if (bestD < 0) return;
    let d = c.start - s;
    while (d < 0) d += length;
    if (d <= lookAhead && d < bestD) { best = i; bestD = d; }
  });
  return best;
}

export interface MapKart {
  x: number;
  z: number;
  yaw: number;
}

const NS = 'http://www.w3.org/2000/svg';

/**
 * The whole track, top down (north up, like the menu maps): every kart as a
 * dot, you as an arrow, and the next tight corner in red so it never comes as
 * a surprise. Pure DOM; Game feeds it kart positions each frame.
 */
export class TrackMap {
  private svg: SVGSVGElement;
  private corner: SVGPathElement;
  private dots: SVGElement[] = [];
  private you = -1;
  private path: TrackPath | null = null;
  private spans: CornerSpan[] = [];
  private cornerPaths: string[] = [];
  private shown = -2;
  private ox = 0;
  private oz = 0;
  private last: string[] = [];
  private turn = 0;

  constructor(private readonly root: HTMLElement) {
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('aria-hidden', 'true');
    root.appendChild(this.svg);
    this.corner = document.createElementNS(NS, 'path');
  }

  /** A new race: the track outline and one marker per kart (`colors` are CSS colours). */
  setup(path: TrackPath, karts: { color: string; you: boolean }[]) {
    this.path = path;
    const pts = path.samples.filter((_, i) => i % 3 === 0);
    const xs = pts.map((p) => -p.x);
    const zs = pts.map((p) => -p.z);
    const minX = Math.min(...xs);
    const minZ = Math.min(...zs);
    const w = Math.max(...xs) - minX;
    const h = Math.max(...zs) - minZ;
    const size = Math.max(w, h);
    const pad = size * 0.09;
    const vb = size + pad * 2;
    // centre the shorter side
    this.ox = -minX + pad + (size - w) / 2;
    this.oz = -minZ + pad + (size - h) / 2;
    const P = (x: number, z: number) => `${(-x + this.ox).toFixed(1)},${(-z + this.oz).toFixed(1)}`;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${P(p.x, p.z)}`).join('') + 'Z';
    const start = path.frameAt(path.def.startAt * path.length);
    const bar = path.def.width * 0.9;
    const svg = this.svg;
    svg.setAttribute('viewBox', `0 0 ${vb.toFixed(0)} ${vb.toFixed(0)}`);
    svg.innerHTML =
      `<path d="${d}" fill="none" stroke="rgba(31,42,68,0.85)" stroke-width="${(size / 13).toFixed(1)}" stroke-linejoin="round"/>` +
      `<path d="${d}" fill="none" stroke="rgba(255,255,255,0.92)" stroke-width="${(size / 42).toFixed(1)}" stroke-linejoin="round"/>` +
      `<line x1="${(-(start.x + start.rx * bar) + this.ox).toFixed(1)}" y1="${(-(start.z + start.rz * bar) + this.oz).toFixed(1)}" x2="${(-(start.x - start.rx * bar) + this.ox).toFixed(1)}" y2="${(-(start.z - start.rz * bar) + this.oz).toFixed(1)}" stroke="#fff" stroke-width="${(size / 36).toFixed(1)}" stroke-linecap="round"/>`;
    this.corner = document.createElementNS(NS, 'path');
    this.corner.setAttribute('fill', 'none');
    this.corner.setAttribute('stroke', '#ff5a5f');
    this.corner.setAttribute('stroke-width', (size / 26).toFixed(1));
    this.corner.setAttribute('stroke-linecap', 'round');
    this.corner.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(this.corner);

    this.spans = tightCorners(path);
    const L = path.length;
    this.cornerPaths = this.spans.map((c) => {
      const out: string[] = [];
      for (let t = c.start; t <= c.end + 0.01; t += 3) {
        const f = path.frameAt(t % L);
        out.push(`${out.length ? 'L' : 'M'}${P(f.x, f.z)}`);
      }
      return out.join('');
    });
    this.shown = -2;

    // a Rampage's 128 karts get small dots, or they'd join up into a chain
    const r = size / (karts.length > 40 ? 60 : 26);
    const mine = size / 26;
    this.dots = karts.map((k) => {
      const el = document.createElementNS(NS, k.you ? 'path' : 'circle') as SVGElement;
      if (k.you) {
        const a = mine * 1.5;
        el.setAttribute('d', `M${(a * 1.3).toFixed(1)},0L${(-a).toFixed(1)},${a.toFixed(1)}L${(-a * 0.45).toFixed(1)},0L${(-a).toFixed(1)},${(-a).toFixed(1)}Z`);
        el.setAttribute('fill', '#ffd23f');
        el.setAttribute('stroke', '#1f2a44');
        el.setAttribute('stroke-width', (size / 80).toFixed(1));
        el.setAttribute('stroke-linejoin', 'round');
      } else {
        el.setAttribute('r', r.toFixed(1));
        el.setAttribute('fill', k.color);
        el.setAttribute('stroke', '#fff');
        el.setAttribute('stroke-width', (size / 110).toFixed(1));
      }
      return el;
    });
    this.you = karts.findIndex((k) => k.you);
    // you on top
    this.dots.forEach((el, i) => { if (i !== this.you) svg.appendChild(el); });
    if (this.you >= 0) svg.appendChild(this.dots[this.you]!);
    this.last = karts.map(() => '');
  }

  /** Every kart's position (same order as setup) and how far along the lap you are. */
  update(karts: MapKart[], youS: number) {
    if (!this.path) return;
    // a Rampage's 128 karts take turns, a quarter a frame, so the map stays cheap on phones
    const share = karts.length > 40 ? 4 : 1;
    this.turn = (this.turn + 1) % share;
    karts.forEach((k, i) => {
      if (i !== this.you && i % share !== this.turn) return;
      const el = this.dots[i];
      if (!el) return;
      const x = (-k.x + this.ox).toFixed(1);
      const y = (-k.z + this.oz).toFixed(1);
      let v: string;
      if (i === this.you) {
        // forward (sin yaw, cos yaw) in the world is (-sin, -cos) on the map
        const deg = (Math.atan2(-Math.cos(k.yaw), -Math.sin(k.yaw)) * 180) / Math.PI;
        v = `translate(${x} ${y}) rotate(${deg.toFixed(0)})`;
      } else v = `translate(${x} ${y})`;
      if (this.last[i] === v) return;
      this.last[i] = v;
      el.setAttribute('transform', v);
    });
    const next = nextCorner(this.spans, youS, this.path.length);
    if (next !== this.shown) {
      this.shown = next;
      this.corner.setAttribute('d', next >= 0 ? this.cornerPaths[next]! : '');
    }
  }

  /** Live races: a rival who dropped out leaves the map. */
  setGone(i: number, gone: boolean) {
    this.dots[i]?.setAttribute('display', gone ? 'none' : 'inline');
  }

  /** Rampage: a wrecked kart's dot goes grey until it respawns. */
  setWrecked(i: number, on: boolean) {
    const el = this.dots[i];
    if (!el || i === this.you || el.classList.contains('wrecked') === on) return;
    el.classList.toggle('wrecked', on);
    if (on) el.setAttribute('data-fill', el.getAttribute('fill') ?? '');
    el.setAttribute('fill', on ? '#8a8f99' : el.getAttribute('data-fill') || '#fff');
    el.setAttribute('opacity', on ? '0.7' : '1');
  }

  set visible(on: boolean) {
    this.root.classList.toggle('hidden', !on);
  }
}
