import {
  BoxGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group,
  LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, RingGeometry, Shape, ShapeGeometry,
  SRGBColorSpace, type Material, type Object3D,
} from 'three';
import { fmtSeconds, type Cone, type PaddockBests, type Pin } from '../paddock/games';
import { PADDOCK_SPOTS, RAMP, RING, type Rect } from '../track/paddock';
import { disposeObject3D } from './dispose';

/**
 * The Paddock's plaza (docs/paddock-plan.md): paving, paint, the pond, ramps,
 * cones, pins, gates, the loop, planters, lamps, signs with your bests and the
 * skid-art pad, whose tyre marks stay in rainbow colours. Looks only: where
 * things are comes from PADDOCK_SPOTS, what they do from paddock/games.ts.
 */

const S = PADDOCK_SPOTS;
const SKID_PX_PER_M = 10;

/** A canvas texture with no mip levels (redrawn often; see canvasTexture for why not GPU mips on sRGB). */
function liveTexture(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  return t;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Flat on the ground, facing up, `yaw` turning it (0: its top edge toward +Z). */
function flat(mesh: Mesh, x: number, z: number, y: number, yaw = 0): Mesh {
  mesh.rotation.order = 'YXZ';
  mesh.rotation.set(-Math.PI / 2, yaw, 0);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  return mesh;
}

/** Words painted on the ground. */
function floorWords(text: string, w: number, h: number, color = '#ffffff'): Mesh {
  const [c, g] = canvas(512, Math.round((512 * h) / w));
  g.fillStyle = color;
  g.font = `900 ${Math.round(c.height * 0.72)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.globalAlpha = 0.85;
  g.fillText(text, c.width / 2, c.height / 2);
  const mat = new MeshBasicMaterial({ map: liveTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  return new Mesh(new PlaneGeometry(w, h), mat);
}

/** A rectangle outline painted on the ground. */
function outline(r: Rect, width: number, color: number, y: number): Group {
  const g = new Group();
  const mat = new MeshBasicMaterial({ color });
  const sides: [number, number, number, number][] = [
    [r.x, r.z - r.hz, r.hx * 2 + width, width],
    [r.x, r.z + r.hz, r.hx * 2 + width, width],
    [r.x - r.hx, r.z, width, r.hz * 2],
    [r.x + r.hx, r.z, width, r.hz * 2],
  ];
  for (const [x, z, w, h] of sides) g.add(flat(new Mesh(new PlaneGeometry(w, h), mat), x, z, y));
  return g;
}

interface Sign {
  mesh: Group;
  draw(title: string, line: string): void;
}

/** A board on two posts, readable from both sides. */
function sign(x: number, z: number, yaw: number, accent: string): Sign {
  const [c, g] = canvas(512, 256);
  const tex = liveTexture(c);
  // two boards back to back, so it reads (not mirrored) from both sides
  const board = new Mesh(new PlaneGeometry(6, 3), new MeshBasicMaterial({ map: tex }));
  board.position.y = 4.2;
  const back = board.clone();
  back.rotation.y = Math.PI;
  const group = new Group();
  const postMat = new MeshStandardMaterial({ color: 0x2b2f3a, flatShading: true });
  for (const side of [-1, 1]) {
    const post = new Mesh(new CylinderGeometry(0.12, 0.15, 5.5, 6), postMat);
    post.position.set(side * 2.7, 2.75, -0.05);
    group.add(post);
  }
  group.add(board, back);
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  return {
    mesh: group,
    draw(title, line) {
      g.fillStyle = '#1d1b2b';
      g.fillRect(0, 0, 512, 256);
      g.fillStyle = accent;
      g.fillRect(0, 0, 512, 20);
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '900 64px system-ui, sans-serif';
      g.fillText(title, 256, 92);
      g.fillStyle = '#ffd23f';
      g.font = '700 44px system-ui, sans-serif';
      g.fillText(line, 256, 182);
      tex.needsUpdate = true;
    },
  };
}

/** A drive-through arch across a lane heading +X, at `x`. */
function gate(x: number, z: number, halfWidth: number, color: number, label: string): Group {
  const g = new Group();
  const mat = new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6, flatShading: true });
  for (const side of [-1, 1]) {
    // tall: the chase camera passes under the bar
    const post = new Mesh(new BoxGeometry(0.6, 8, 0.6), mat);
    post.position.set(0, 4, side * halfWidth);
    post.castShadow = true;
    g.add(post);
  }
  const [c, ctx] = canvas(512, 64);
  ctx.fillStyle = `#${new Color(color).getHexString()}`;
  ctx.fillRect(0, 0, 512, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 34);
  // BoxGeometry's faces: +X, -X first; the label goes on those, facing along the lane both ways
  const face = new MeshBasicMaterial({ map: liveTexture(c) });
  const bar = new Mesh(new BoxGeometry(0.5, 1.1, halfWidth * 2 + 0.6), [face, face, mat, mat, mat, mat]);
  bar.position.y = 8.2;
  g.add(bar);
  g.position.set(x, 0, z);
  return g;
}

function wedge(color: number): Mesh {
  // side profile: low end at -L/2, lip at +L/2, extruded across the width
  const shape = new Shape();
  shape.moveTo(-RAMP.length / 2, 0);
  shape.lineTo(RAMP.length / 2, 0);
  shape.lineTo(RAMP.length / 2, RAMP.height);
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, { depth: RAMP.halfWidth * 2, bevelEnabled: false });
  geo.translate(0, 0, -RAMP.halfWidth);
  // profile x runs along the ramp's heading: turn it onto +Z
  geo.rotateY(-Math.PI / 2);
  const m = new Mesh(geo, new MeshStandardMaterial({ color, flatShading: true, roughness: 0.6 }));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function pinMesh(): Mesh {
  const geo = new CylinderGeometry(0.16, 0.24, 1.2, 8);
  geo.translate(0, 0.6, 0);
  const m = new Mesh(geo, new MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  const band = new Mesh(new CylinderGeometry(0.2, 0.2, 0.12, 8), new MeshStandardMaterial({ color: 0xe8402f }));
  band.position.y = 0.85;
  m.add(band);
  m.castShadow = true;
  return m;
}

function coneMesh(): Mesh {
  const geo = new ConeGeometry(0.4, 1.1, 10);
  geo.translate(0, 0.55, 0);
  const m = new Mesh(geo, new MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.5 }));
  const stripe = new Mesh(new CylinderGeometry(0.19, 0.26, 0.18, 10), new MeshStandardMaterial({ color: 0xffffff }));
  stripe.position.y = 0.62;
  m.add(stripe);
  m.castShadow = true;
  return m;
}

/** Fly / topple a pin or cone mesh from its state. */
function place(m: Object3D, p: Pin | Cone, r: number) {
  m.rotation.order = 'YXZ';
  m.rotation.set(p.tilt, p.heading, 0);
  m.position.set(p.x, p.y + Math.sin(p.tilt) * r, p.z);
}

export class PaddockScenery {
  readonly group = new Group();
  private readonly skidCtx: CanvasRenderingContext2D;
  private readonly skidTex: CanvasTexture;
  private skidDirty = false;
  private readonly pins: Mesh[] = [];
  private readonly cones: Mesh[] = [];
  private readonly water: Mesh;
  private readonly signs: { slalom: Sign; zone: Sign; parking: Sign; donut: Sign; bowling: Sign; drift: Sign };
  private readonly lamps: Material;

  constructor(lowDetail: boolean) {
    const g = this.group;
    const groundY = 0.008;

    // paving: the whole inside of the ring road (the road draws over its edge)
    const shape = new Shape();
    const { x, z, hx, hz, r } = RING;
    shape.moveTo(x - hx + r, z - hz);
    shape.lineTo(x + hx - r, z - hz);
    shape.absarc(x + hx - r, z - hz + r, r, -Math.PI / 2, 0, false);
    shape.lineTo(x + hx, z + hz - r);
    shape.absarc(x + hx - r, z + hz - r, r, 0, Math.PI / 2, false);
    shape.lineTo(x - hx + r, z + hz);
    shape.absarc(x - hx + r, z + hz - r, r, Math.PI / 2, Math.PI, false);
    shape.lineTo(x - hx, z - hz + r);
    shape.absarc(x - hx + r, z - hz + r, r, Math.PI, Math.PI * 1.5, false);
    const plazaGeo = new ShapeGeometry(shape, 12);
    // shape space is x / y: lay it on x / z
    plazaGeo.rotateX(Math.PI / 2);
    const plaza = new Mesh(plazaGeo, new MeshStandardMaterial({ color: 0x5a5666, roughness: 0.95, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }));
    plaza.position.y = groundY;
    plaza.receiveShadow = true;
    g.add(plaza);

    const paintY = 0.03;
    // donut pad
    const d = S.donut;
    g.add(flat(new Mesh(new CircleGeometry(d.r, 48), new MeshStandardMaterial({ color: 0x6a4f7d, roughness: 0.9 })), d.x, d.z, 0.02));
    g.add(flat(new Mesh(new RingGeometry(d.r - 0.5, d.r, 64), new MeshBasicMaterial({ color: 0xffd23f })), d.x, d.z, paintY));
    g.add(flat(new Mesh(new RingGeometry(3, 3.6, 32), new MeshBasicMaterial({ color: 0xffffff })), d.x, d.z, paintY));
    g.add(flat(floorWords('DONUTS', 22, 5), d.x, d.z - d.r * 0.55, paintY + 0.005, Math.PI));

    // drift zone: yellow box and words
    g.add(outline(S.driftZone, 0.6, 0xffd23f, paintY));
    g.add(flat(floorWords('DRIFT ZONE', 40, 7, '#ffd23f'), S.driftZone.x, S.driftZone.z, paintY, Math.PI));

    // slalom lane edges
    const sl = S.slalom;
    const laneLen = sl.endX - sl.startX;
    for (const side of [-1, 1]) {
      g.add(flat(new Mesh(new PlaneGeometry(laneLen, 0.35), new MeshBasicMaterial({ color: 0xffffff })), sl.startX + laneLen / 2, sl.z + side * 6, paintY));
    }
    g.add(gate(sl.startX, sl.z, 6.5, 0x2fbf71, 'SLALOM'));
    g.add(gate(sl.endX, sl.z, 6.5, 0xff4d6d, 'FINISH'));
    // arrows on the ground: which side of each cone
    sl.cones.forEach((cx, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const dot = flat(new Mesh(new CircleGeometry(0.7, 12), new MeshBasicMaterial({ color: 0x2fbf71 })), cx, sl.z + side * 3, paintY);
      g.add(dot);
    });
    for (let i = 0; i < sl.cones.length; i++) {
      const m = coneMesh();
      this.cones.push(m);
      g.add(m);
    }

    // parking: lane, gate and box
    const pk = S.parking;
    g.add(gate(pk.gateX, pk.z, 6.5, 0x3d8bff, 'PARKING'));
    g.add(outline(pk.box, 0.3, 0xffffff, paintY));
    g.add(flat(floorWords('P', 3, 3), pk.box.x, pk.box.z, paintY, -Math.PI / 2));
    g.add(flat(new Mesh(new PlaneGeometry(pk.box.x - pk.gateX, 0.3), new MeshBasicMaterial({ color: 0x3d8bff })), (pk.box.x + pk.gateX) / 2, pk.z - 6, paintY));
    g.add(flat(new Mesh(new PlaneGeometry(pk.box.x - pk.gateX, 0.3), new MeshBasicMaterial({ color: 0x3d8bff })), (pk.box.x + pk.gateX) / 2, pk.z + 6, paintY));

    // bowling lane and pins
    const b = S.bowling;
    g.add(flat(new Mesh(new PlaneGeometry(44, 5.5), new MeshStandardMaterial({ color: 0xd9a066, roughness: 0.6 })), b.x - 18, b.z, 0.02));
    g.add(flat(floorWords('BOWLING', 18, 3.5, '#7a4a1e'), b.x - 26, b.z, paintY, -Math.PI / 2));
    for (let i = 0; i < 10; i++) {
      const m = pinMesh();
      this.pins.push(m);
      g.add(m);
    }

    // the pond: sandy rim, water a touch above the ground so a sunk kart sits in it
    const pond = S.pond;
    g.add(flat(new Mesh(new PlaneGeometry(pond.hx * 2 + 3, pond.hz * 2 + 3), new MeshStandardMaterial({ color: 0xe6c88f, roughness: 1 })), pond.x, pond.z, 0.015));
    this.water = flat(
      new Mesh(new PlaneGeometry(pond.hx * 2, pond.hz * 2), new MeshStandardMaterial({ color: 0x3aa7d8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.88, emissive: 0x0b3a5a })),
      pond.x, pond.z, 0.35,
    );
    g.add(this.water);
    // a rubber duck, bobbing
    const duck = new Group();
    const yellow = new MeshStandardMaterial({ color: 0xffd23f, flatShading: true });
    const body = new Mesh(new CylinderGeometry(0.9, 1.1, 1, 10), yellow);
    body.position.y = 0.5;
    const head = new Mesh(new CylinderGeometry(0.55, 0.6, 0.9, 10), yellow);
    head.position.set(0, 1.3, 0.5);
    const beak = new Mesh(new ConeGeometry(0.22, 0.5, 6), new MeshStandardMaterial({ color: 0xff8a3d }));
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, 1.25, 1.05);
    duck.add(body, head, beak);
    duck.position.set(pond.x + 5, 0.2, pond.z - 3);
    duck.name = 'duck';
    g.add(duck);

    // ramps: the pond pair and the kickers, with arrows on the run-up
    const tri = new Shape();
    tri.moveTo(0, -1);
    tri.lineTo(0.9, 0.4);
    tri.lineTo(-0.9, 0.4);
    tri.closePath();
    // shape -y becomes +Z, its face up
    const arrowGeo = new ShapeGeometry(tri);
    arrowGeo.rotateX(-Math.PI / 2);
    const white = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 });
    for (const rp of S.ramps) {
      const m = wedge(rp.gap ? 0xff8a3d : 0xffd23f);
      m.position.set(rp.x, 0, rp.z);
      m.rotation.y = rp.yaw;
      g.add(m);
      for (let i = 1; i <= 3; i++) {
        const arrow = new Mesh(arrowGeo, white);
        arrow.rotation.y = rp.yaw;
        const back = RAMP.length / 2 + i * 4;
        arrow.position.set(rp.x - Math.sin(rp.yaw) * back, paintY, rp.z - Math.cos(rp.yaw) * back);
        g.add(arrow);
      }
    }

    // the loop you can't ride yet
    const l = S.loop;
    // a band of track standing on its edge, curling up and over (axis across the approach)
    const loopGeo = new CylinderGeometry(l.r, l.r, 7, 56, 1, true);
    loopGeo.rotateX(Math.PI / 2);
    const loop = new Mesh(loopGeo, new MeshStandardMaterial({ color: 0xd36bff, emissive: 0x4a1d66, flatShading: true, side: DoubleSide }));
    loop.position.set(l.x, l.r + 0.2, l.z);
    loop.castShadow = true;
    g.add(loop);
    const closed = sign(l.x - 3, l.z, Math.PI / 2, '#d36bff');
    closed.draw('LOOP', 'Coming in Kart Racer 4');
    g.add(closed.mesh);

    // skid-art pad: the canvas keeps every tyre mark
    const sa = S.skidArt;
    const [sc, sctx] = canvas(Math.round(sa.hx * 2 * SKID_PX_PER_M), Math.round(sa.hz * 2 * SKID_PX_PER_M));
    sctx.fillStyle = '#f4f1ea';
    sctx.fillRect(0, 0, sc.width, sc.height);
    this.skidCtx = sctx;
    this.skidTex = liveTexture(sc);
    // laid flat, the plane's +y (the canvas's top row) points to -Z: canvas x / y map to world x / z
    const pad = new Mesh(new PlaneGeometry(sa.hx * 2, sa.hz * 2), new MeshBasicMaterial({ map: this.skidTex }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(sa.x, 0.022, sa.z);
    g.add(pad);
    g.add(outline(sa, 0.5, 0xff4d6d, paintY));

    // planters with a tree each
    const stone = new MeshStandardMaterial({ color: 0xb9a89a, flatShading: true });
    const leaf = new MeshStandardMaterial({ color: 0x3fb36a, flatShading: true });
    const trunk = new MeshStandardMaterial({ color: 0x8a5a3b, flatShading: true });
    for (const p of S.planters) {
      const pot = new Mesh(new CylinderGeometry(p.r - 0.6, p.r - 0.4, 0.8, 14), stone);
      pot.position.set(p.x, 0.4, p.z);
      const t = new Mesh(new CylinderGeometry(0.3, 0.4, 2.4, 6), trunk);
      t.position.set(p.x, 1.6, p.z);
      const top = new Mesh(new ConeGeometry(2.6, 5, 7), leaf);
      top.position.set(p.x, 5, p.z);
      top.castShadow = !lowDetail;
      g.add(pot, t, top);
    }

    // warm lamps round the plaza for the sunset
    this.lamps = new MeshBasicMaterial({ color: 0xffe2a8 });
    const pole = new MeshStandardMaterial({ color: 0x2b2f3a, flatShading: true });
    const inset = 14;
    const lampSpots: [number, number][] = [];
    for (let i = 0; i <= 6; i++) {
      const lx = RING.x - RING.hx + inset + (i / 6) * (RING.hx * 2 - inset * 2);
      lampSpots.push([lx, RING.z - RING.hz + inset], [lx, RING.z + RING.hz - inset]);
    }
    for (const [lx, lz] of lampSpots) {
      const p = new Mesh(new CylinderGeometry(0.1, 0.14, 6, 5), pole);
      p.position.set(lx, 3, lz);
      const bulb = new Mesh(new CircleGeometry(0.45, 10), this.lamps);
      bulb.position.set(lx, 6.1, lz);
      bulb.rotation.x = Math.PI / 2;
      const glow = new Mesh(new CylinderGeometry(0.35, 0.45, 0.4, 8), this.lamps);
      glow.position.set(lx, 6, lz);
      g.add(p, glow);
    }

    // signs with your bests
    this.signs = {
      slalom: sign(sl.startX - 6, sl.z - 10, -Math.PI / 2, '#2fbf71'),
      zone: sign(S.driftZone.x + S.driftZone.hx + 3, S.driftZone.z + S.driftZone.hz - 2, -Math.PI / 2, '#ffd23f'),
      parking: sign(pk.gateX - 6, pk.z + 10, -Math.PI / 2, '#3d8bff'),
      donut: sign(d.x, d.z - d.r - 3, Math.PI, '#d36bff'),
      bowling: sign(b.x - 10, b.z - 8, -Math.PI / 2, '#ff8a3d'),
      drift: sign(RING.x, RING.z + 26, Math.PI, '#ff4d6d'),
    };
    for (const s of Object.values(this.signs)) g.add(s.mesh);
  }

  /** Redraw the signs from the bests. */
  setBests(b: PaddockBests) {
    const s = this.signs;
    s.slalom.draw('SLALOM', b.slalom === null ? 'Weave all 8 cones' : `Best ${fmtSeconds(b.slalom)} s`);
    s.zone.draw('DRIFT ZONE', b.driftZone ? `Best ${b.driftZone.toFixed(1)} s` : 'Hold one drift in here');
    s.parking.draw('PARKING', b.parking === null ? 'Gate fast, stop in the box' : `Best ${b.parking.toFixed(2)} m`);
    s.donut.draw('DONUTS', b.donuts ? `Best x${b.donuts}` : 'Drift full circles');
    s.bowling.draw('BOWLING', b.strikes ? `${b.strikes} strike${b.strikes === 1 ? '' : 's'}` : 'Go for a strike');
    s.drift.draw('DRIFT CHAIN', b.drift ? `Best ${Math.round(b.drift).toLocaleString('en-GB')}` : 'Chain drifts for x5');
  }

  /** A dab of paint on the skid-art pad, if (x, z) is on it. */
  paint(x: number, z: number, radius: number, hue: number) {
    const sa = S.skidArt;
    if (Math.abs(x - sa.x) > sa.hx || Math.abs(z - sa.z) > sa.hz) return;
    const px = (x - (sa.x - sa.hx)) * SKID_PX_PER_M;
    const py = (z - (sa.z - sa.hz)) * SKID_PX_PER_M;
    const g = this.skidCtx;
    g.fillStyle = `hsl(${Math.round(hue) % 360} 85% 55%)`;
    g.beginPath();
    g.arc(px, py, Math.max(1, radius * SKID_PX_PER_M), 0, Math.PI * 2);
    g.fill();
    this.skidDirty = true;
  }

  update(time: number, pins: Pin[], cones: Cone[]) {
    if (this.skidDirty) {
      this.skidTex.needsUpdate = true;
      this.skidDirty = false;
    }
    pins.forEach((p, i) => place(this.pins[i]!, p, 0.22));
    cones.forEach((c, i) => place(this.cones[i]!, c, 0.3));
    this.water.position.y = 0.35 + Math.sin(time * 1.3) * 0.03;
    const duck = this.group.getObjectByName('duck');
    if (duck) {
      duck.position.y = 0.2 + Math.sin(time * 2.1) * 0.08;
      duck.rotation.y = Math.sin(time * 0.3) * 1.2;
    }
  }

  dispose() {
    disposeObject3D(this.group);
  }
}
