import type { TrackPath } from '../track/trackPath';
import { nextCorner, tightCorners, type CornerSpan } from './trackMap';

export interface SatnavKart {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
}

const NS = 'http://www.w3.org/2000/svg';
/** metres from the centre to the rim: the map shows ~200 m across */
export const SATNAV_RADIUS = 100;
/** you sit this far below the centre, so the map shows more road ahead (~62% down) */
const YOU_DROP = 24;
/** rivals further than this from the centre become arrows on the rim */
const RIM = SATNAV_RADIUS - 13;
/** how fast the map turns after you (1/s): a little lag, so a drift's sideways yaw doesn't spin it */
const TURN_RATE = 5;

/** The angle (degrees) to turn the map by so `heading` (radians, world yaw) points up. */
export function satnavRotation(heading: number): number {
  // forward (sin, cos) in the world is (-sin, -cos) on the map (north up, like TrackMap)
  const a = Math.atan2(-Math.cos(heading), -Math.sin(heading));
  return (-90 - (a * 180) / Math.PI);
}

/** Where to look: the way you move when moving (drifts slide), else the way you face. */
export function satnavHeading(k: SatnavKart): number {
  return Math.hypot(k.vx, k.vz) > 4 ? Math.atan2(k.vx, k.vz) : k.yaw;
}

/** Turn `from` toward `to` (radians) the short way round, by `t` of the gap. */
export function turnToward(from: number, to: number, t: number): number {
  let d = to - from;
  d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
  return from + d * t;
}

/**
 * A satnav: the road around you, heading up (it turns with you), ~200 m
 * across, you in the lower third, the next tight corner in red, rivals as dots
 * and, off the map, as arrows on the rim. Pure DOM like TrackMap; the path is
 * built once and each frame only moves one group.
 */
export class SatnavMap {
  private svg: SVGSVGElement;
  private world: SVGGElement;
  private corner: SVGPathElement;
  private rivals: { dot: SVGCircleElement; arrow: SVGPathElement; i: number }[] = [];
  private path: TrackPath | null = null;
  private spans: CornerSpan[] = [];
  private cornerPaths: string[] = [];
  private shown = -2;
  private you = -1;
  private heading = 0;
  private fresh = true;
  private last = '';

  constructor(private readonly root: HTMLElement) {
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('aria-hidden', 'true');
    root.appendChild(this.svg);
    this.world = document.createElementNS(NS, 'g');
    this.corner = document.createElementNS(NS, 'path');
  }

  /** A new race: the road and one marker per kart (`color` is CSS). */
  setup(path: TrackPath, karts: { color: string; you: boolean }[]) {
    this.path = path;
    const R = SATNAV_RADIUS;
    const P = (x: number, z: number) => `${(-x).toFixed(1)},${(-z).toFixed(1)}`;
    const pts = path.samples.filter((_, i) => i % 2 === 0);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${P(p.x, p.z)}`).join('') + 'Z';
    const W = path.def.width;
    const start = path.frameAt(path.def.startAt * path.length);
    const bar = W / 2;
    const svg = this.svg;
    svg.setAttribute('viewBox', `${-R} ${-R - YOU_DROP} ${2 * R} ${2 * R}`);
    svg.innerHTML =
      `<defs><clipPath id="satnav-clip"><circle cx="0" cy="${-YOU_DROP}" r="${R}"/></clipPath></defs>`;
    const clip = document.createElementNS(NS, 'g');
    clip.setAttribute('clip-path', 'url(#satnav-clip)');
    this.world = document.createElementNS(NS, 'g');
    this.world.innerHTML =
      `<path d="${d}" fill="none" stroke="rgba(31,42,68,0.9)" stroke-width="${(W + 7).toFixed(1)}" stroke-linejoin="round"/>` +
      `<path d="${d}" fill="none" stroke="rgba(255,255,255,0.92)" stroke-width="${W.toFixed(1)}" stroke-linejoin="round"/>` +
      `<line x1="${-(start.x + start.rx * bar)}" y1="${-(start.z + start.rz * bar)}" x2="${-(start.x - start.rx * bar)}" y2="${-(start.z - start.rz * bar)}" stroke="#1f2a44" stroke-width="3" stroke-dasharray="3 3"/>`;
    this.corner = document.createElementNS(NS, 'path');
    this.corner.setAttribute('fill', 'none');
    this.corner.setAttribute('stroke', '#ff5a5f');
    this.corner.setAttribute('stroke-width', (W * 0.85).toFixed(1));
    this.corner.setAttribute('stroke-linecap', 'round');
    this.corner.setAttribute('stroke-linejoin', 'round');
    this.world.appendChild(this.corner);
    clip.appendChild(this.world);
    svg.appendChild(clip);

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

    this.you = karts.findIndex((k) => k.you);
    this.rivals = [];
    karts.forEach((k, i) => {
      if (k.you) return;
      const dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('r', '7');
      dot.setAttribute('fill', k.color);
      dot.setAttribute('stroke', '#fff');
      dot.setAttribute('stroke-width', '2.5');
      const arrow = document.createElementNS(NS, 'path');
      arrow.setAttribute('d', 'M9,0L-6,7.5L-3,0L-6,-7.5Z');
      arrow.setAttribute('fill', k.color);
      arrow.setAttribute('stroke', '#fff');
      arrow.setAttribute('stroke-width', '2.5');
      arrow.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(dot);
      svg.appendChild(arrow);
      this.rivals.push({ dot, arrow, i });
    });
    // you: fixed in the lower third, pointing up
    const me = document.createElementNS(NS, 'path');
    me.setAttribute('d', 'M0,-13L10,10L0,4L-10,10Z');
    me.setAttribute('fill', '#ffd23f');
    me.setAttribute('stroke', '#1f2a44');
    me.setAttribute('stroke-width', '3');
    me.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(me);
    this.fresh = true;
    this.last = '';
  }

  /** Every kart (same order as setup), how far along the lap you are, and the frame's seconds. */
  update(karts: SatnavKart[], youS: number, dt: number) {
    const me = karts[this.you];
    if (!this.path || !me) return;
    const target = satnavHeading(me);
    this.heading = this.fresh ? target : turnToward(this.heading, target, 1 - Math.exp(-TURN_RATE * dt));
    this.fresh = false;
    const rot = satnavRotation(this.heading);
    const v = `rotate(${rot.toFixed(1)}) translate(${me.x.toFixed(1)} ${me.z.toFixed(1)})`;
    if (v !== this.last) {
      this.last = v;
      this.world.setAttribute('transform', v);
    }
    const rad = (rot * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    for (const r of this.rivals) {
      const k = karts[r.i];
      if (!k) continue;
      // relative to you on the map (-x, -z), then turned like the map
      const dx = me.x - k.x;
      const dy = me.z - k.z;
      const px = dx * c - dy * s;
      const py = dx * s + dy * c;
      const ex = px;
      const ey = py + YOU_DROP;
      const dist = Math.hypot(ex, ey);
      const off = dist > RIM;
      r.dot.style.display = off ? 'none' : '';
      r.arrow.style.display = off ? '' : 'none';
      if (off) {
        const ax = (ex / dist) * RIM;
        const ay = (ey / dist) * RIM - YOU_DROP;
        const deg = (Math.atan2(ey, ex) * 180) / Math.PI;
        r.arrow.setAttribute('transform', `translate(${ax.toFixed(1)} ${ay.toFixed(1)}) rotate(${deg.toFixed(0)})`);
      } else {
        r.dot.setAttribute('cx', px.toFixed(1));
        r.dot.setAttribute('cy', py.toFixed(1));
      }
    }
    const next = nextCorner(this.spans, youS, this.path.length);
    if (next !== this.shown) {
      this.shown = next;
      this.corner.setAttribute('d', next >= 0 ? this.cornerPaths[next]! : '');
    }
  }

  set visible(on: boolean) {
    this.root.classList.toggle('hidden', !on);
  }
}
