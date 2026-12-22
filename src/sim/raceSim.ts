import { atan2, cos, hypot, sin } from '../core/detMath.js';
import { PhysicsWorld } from '../core/physics.js';
import type { BoostPadSpot } from '../track/pads.js';
import { onBoostPad } from '../track/pads.js';
import type { TrackPath, Projection } from '../track/trackPath.js';
import type { WallSegment } from '../track/walls.js';
import { autopilot, curvatureAhead, type AutopilotOptions } from './autopilot.js';
import { ITEM_RULES, placeItemBoxes, type ItemBox } from './items.js';
import { lineLateralAt, racingLine } from '../track/racingLine.js';
import {
  addBoost, applyResolvedMovement, createKartState, NO_INPUT, stepKart, TUNING,
  type DriftLevel, type KartEvent, type KartInput, type KartState, type Surface,
} from './kartPhysics.js';
import { EASY_RULES, easySteer } from './easy.js';
import { Race, type RaceEvent } from './race.js';
import { StartTimer, type StartResult } from './startBoost.js';
import { chainLeft, newRampage, nextChain, RAMPAGE, stepsLeft, timeBonus, trafficSpeed, type RampageState, type TakedownKind } from './rampage.js';

/** Distance at which two karts touch (their circles overlap). */
export const KART_CONTACT = 2.1;

export interface AiProfile extends AutopilotOptions {
  /** top-speed multiplier (1 = same kart as the player) */
  speed: number;
  /** chance of a perfect rocket start, 0..1 */
  rocketStart: number;
  /** how far the line wanders from side to side, metres */
  wander: number;
  /** 0..1: how well it goes for boost boxes and times their use (default 0) */
  itemSkill?: number;
  /** alongside you: how hard it leans on you (0..1), or below 0 gives you room */
  lean?: number;
  /** you close behind: how much of the way it moves across to cover your side, 0..1 */
  block?: number;
  /** saves three boosts and fires them as one X3, late in the lap */
  hoard?: boolean;
  /** quicker than its `speed` by this share at the start of the race, slower by it at the end */
  fade?: number;
  /** pulls out to pass a slower kart instead of sitting on its bumper */
  pass?: boolean;
  /** contact with you: + = you give way more, - = it does (-1..1) */
  shove?: number;
}

/** The part of a driver that decides an input: what `driveLike` reads. */
export type DriverHabits = Partial<Omit<AiProfile, 'speed' | 'rocketStart' | 'fade' | 'shove'>>;

/** How the CPU's habits play out on the road (metres, seconds). */
export const HABITS = {
  /** leaning / giving room: this close along the track, and across it */
  alongside: 4.5,
  leanReach: 6.5,
  /** aims this far past you when leaning, so it presses rather than just sits there */
  press: 2.5,
  /** a polite one leaves you this much room, from this far behind you, and lifts rather than run into you */
  room: 4,
  politeFrom: 14,
  politeLift: 7,
  /** covers your side while you're this far behind */
  blockFrom: 3,
  blockTo: 20,
  /** pulls out for a kart this far ahead that it's catching, if it's this much in the way; passes this wide */
  passFrom: 2,
  passTo: 15,
  passWidth: 2.6,
  passBy: 3.2,
  /** a hoarder waits for this share of the lap */
  hoardFrom: 0.5,
} as const;

/** Easy only: rivals wait for you, so a casual is always in the race and usually wins it. */
export const EASY_PACK = {
  /** ahead of you by more than `slack` m, a rival eases off, up to `ease` of its speed, over `easeOver` m... */
  slack: 25,
  /** ...and by the end of the race it settles in behind you instead */
  slackEnd: -70,
  /** (from this share of the race on) */
  behindBy: 0.85,
  /** each rival waits this much further up the road than the one before it, so they don't crowd round you */
  spread: 12,
  easeOver: 45,
  ease: 0.35,
  /** behind you it gets a small push */
  push: 0.06,
  pushOver: 40,
  /** from this share of the race on, one ahead of you slips up now and then: off the throttle, off its line */
  slipFrom: 0.72,
  slipThrottle: 0.35,
  slipWide: 4,
} as const;

export interface RacerSpec {
  name: string;
  color: number;
  /** null = the player */
  ai: AiProfile | null;
  /**
   * A live rival driven on another phone: its pose is set from the network
   * (`setRemotePose`) instead of simulated here.
   */
  remote?: boolean;
  /** grid position, when it isn't the racer's index (a live race on each phone) */
  gridSlot?: number;
}

/** A pose received for a live rival. */
export interface RemotePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** forward speed, m/s */
  speed: number;
  drift: -1 | 0 | 1;
  /** drawn only (sparks, flames): drift charge 0-3 and boost state, when the rival's game sends them */
  driftLevel?: number;
  boostTime?: number;
  boostPower?: number;
  boostStrength?: number;
}

export interface Racer {
  readonly index: number;
  /** replaced by `takeOver` when a live rival's AI stand-in takes the wheel */
  spec: RacerSpec;
  /**
   * Touches nothing: no kart contact, no boost boxes. Live rivals (and the AI
   * that takes over from one) are ghostly, so the player's run is the same
   * as alone and its replay still verifies.
   */
  readonly ghostly: boolean;
  readonly kart: KartState;
  /** pose at the previous step, for interpolated rendering */
  readonly prev: { x: number; y: number; z: number; yaw: number };
  proj: Projection;
  readonly race: Race;
  readonly world: PhysicsWorld;
  readonly start: StartTimer;
  lastInput: KartInput;
  /** the input as given, before Easy's nudge: what a replay records (a re-run nudges it again) */
  givenInput: KartInput;
  /** race time when they crossed the line on the final lap, seconds */
  finishTime: number | null;
  /** 1-based, kept up to date every step */
  place: number;
  /** speed multiplier applied this step (AI handicap / rubber band) */
  speedScale: number;
  /** seed for the AI's wandering line */
  readonly seed: number;
  /** stored boosts, 0..ITEM_RULES.maxItems */
  items: number;
  /** item button held last step, so holding it fires once */
  itemHeld: boolean;
  /** seconds until this kart can take another box */
  /** level of the last item boost fired: 1, 2 (x2) or 3 (x3); 0 before any */
  comboLevel: number;
  /** seconds left in which another tap chains into the next combo level */
  comboTimer: number;
  /** seconds spent (nearly) still mid-race; at `UNSTICK.seconds` the kart is put back on the road */
  stuckTime: number;
  /** Rampage: seconds left of a wreck (tumbling, touches nothing); 0 = driving */
  wreck: number;
  /** Rampage: seconds left sliding loose after a hit, before the tyres grip again */
  knocked: number;
  /** Rampage: who last hit this kart (racer index, -1 = nobody) and when (sim time) */
  hitBy: number;
  hitAt: number;
}

export type SimEvent =
  | { racer: number; kind: 'kart'; e: KartEvent }
  | { racer: number; kind: 'race'; e: RaceEvent }
  | { racer: number; kind: 'start'; e: StartResult }
  | { racer: number; kind: 'bump'; impact: number; withKart: boolean }
  | { racer: number; kind: 'item'; e: 'pickup' | 'use'; box?: number; level?: number }
  | { racer: number; kind: 'unstick' }
  /** Rampage: `racer` wrecked by `by` for `points`, putting `bonus` seconds on the clock (0 in overtime) */
  | { racer: number; kind: 'takedown'; by: number; chain: number; how: TakedownKind; points: number; bonus: number }
  /** Rampage: the last seconds start (double points), or the clock ran out with a chain alive (`racer` is the player) */
  | { racer: number; kind: 'frenzy' | 'overtime' }
  | { racer: number; kind: 'respawn' }
  /** Rampage: the run's time is up (`racer` is the player) */
  | { racer: number; kind: 'rampageEnd'; score: number };

/**
 * A kart that sits (nearly) still for `seconds` mid-race is put back on the
 * centre of the road where it is, facing the right way: a new player pinned
 * against a barrier who never found reverse can still finish. In the sim, so
 * replays and the ruleset see it. Not in the Paddock (no road to put you on).
 */
export const UNSTICK = { speed: 1.5, seconds: 3 } as const;

/**
 * Nosing into a barrier turns the kart along it, the way the track runs,
 * instead of pinning it there: while touching a wall and facing into it, the
 * heading swings toward the wall's line at `turn` rad/s times how square the
 * hit is (at least `min` of it, so it finishes the turn and drives off).
 */
export const GLANCE = { turn: 3, min: 0.3 } as const;

/** Checkpoints per lap used by every race in the game (and replays). */
export const RACE_CHECKPOINTS = 16;

export interface RaceSimOptions {
  laps: number;
  checkpoints: number;
  countdown: number;
  /** distance behind the start line of the front row, metres */
  gridBack?: number;
  /** the CPU waits for the player and slips up near the end (Easy) */
  rubberBand?: boolean;
  /** karts on the grid, when not every one is in this sim (live races, their replays) */
  gridSize?: number;
  /** an Easy race (sim/easy.ts): every kart slower, softer barriers, the player's steering nudged off them */
  easy?: boolean;
  /** seconds a taken boost box takes to come back, when it isn't ITEM_RULES.respawn (a full CPU grid needs them sooner) */
  boxRespawn?: number;
  /** what the ground is under a kart, instead of road within the road's width (the Paddock's open plaza) */
  surfaceAt?: (x: number, z: number) => Surface;
  /** the start line, metres along the lap, when it isn't the track's own (a driving school drill) */
  startAt?: number;
  /** boost boxes, instead of the track's own layout (a driving school drill) */
  boxes?: ItemBox[];
  /** a Rampage run (sim/rampage.ts): rivals spread round the track, takedowns, respawns, a clock takedowns add to */
  rampage?: boolean;
}

/** How much of a hit `a` (you) takes on top of its half, when `b` is a CPU kart that shoves. */
const shoveOn = (a: Racer, b: Racer): number => (a.spec.ai || a.spec.remote ? 0 : b.spec.ai?.shove ?? 0);

/**
 * Every kart in a race, stepped together at a fixed rate: handling, walls,
 * kart-to-kart contact, laps and the finishing order. No rendering, so it
 * runs headless in tests (whole races in a fraction of a second) exactly as
 * it does in the browser.
 */
export class RaceSim {
  readonly racers: Racer[];
  /** boost boxes, in a fixed layout per track */
  readonly boxes: ItemBox[];
  time = 0;
  /** a Rampage run's score and chain (null in a race) */
  readonly rampage: RampageState | null;
  private readonly startS: number;

  constructor(
    readonly path: TrackPath,
    walls: WallSegment[],
    readonly pads: BoostPadSpot[],
    specs: RacerSpec[],
    readonly opts: RaceSimOptions,
  ) {
    this.startS = opts.startAt ?? path.def.startAt * path.length;
    const world = new PhysicsWorld(walls);
    this.boxes = opts.boxes ?? placeItemBoxes(path, pads.map((p) => p.s));
    this.racers = specs.map((spec, index) => ({
      index,
      spec,
      ghostly: !!spec.remote,
      kart: createKartState(),
      prev: { x: 0, y: 0, z: 0, yaw: 0 },
      proj: { s: 0, lateral: 0, index: 0 },
      race: new Race({
        laps: opts.laps,
        trackLength: path.length,
        startS: this.startS,
        checkpointCount: opts.checkpoints,
        countdownSeconds: opts.countdown,
      }),
      world: index === 0 ? world : new PhysicsWorld(world),
      start: new StartTimer(),
      lastInput: NO_INPUT,
      givenInput: NO_INPUT,
      finishTime: null,
      place: index + 1,
      speedScale: (spec.ai?.speed ?? 1) * this.classSpeed,
      seed: index * 1.7 + 0.3,
      items: 0,
      itemHeld: false,
      comboLevel: 0,
      comboTimer: 0,
      stuckTime: 0,
      wreck: 0,
      knocked: 0,
      hitBy: -1,
      hitAt: -1e9,
    }));
    this.rampage = opts.rampage ? newRampage() : null;
    this.placeOnGrid();
    if (this.rampage) this.spreadRivals();
  }

  /** top-speed share every kart gets from the race's class (Easy is slower) */
  get classSpeed(): number {
    return this.opts.easy ? EASY_RULES.speed : 1;
  }

  get player(): Racer | undefined {
    return this.racers.find((r) => !r.spec.ai && !r.spec.remote);
  }

  /** Move a live rival to where the network says it is (call before `step`). */
  setRemotePose(r: Racer, p: RemotePose) {
    // remembered here, not in step(), so rendering interpolates between poses
    this.snapshot(r);
    const k = r.kart;
    k.x = p.x;
    k.y = p.y;
    k.z = p.z;
    k.yaw = p.yaw;
    k.vx = sin(p.yaw) * p.speed;
    k.vz = cos(p.yaw) * p.speed;
    k.vy = 0;
    k.driftDir = p.drift;
    k.driftLevel = (p.drift !== 0 ? Math.max(0, Math.min(3, Math.round(p.driftLevel ?? 0))) : 0) as DriftLevel;
    k.boostTime = p.boostTime ?? 0;
    k.boostPower = p.boostPower ?? 0;
    k.boostStrength = p.boostStrength ?? 1;
    r.world.teleport(p.x, p.y, p.z);
  }

  /**
   * A live rival dropped out: from now on the AI drives their kart from
   * where it is. It stays ghostly, so the player's race is unchanged.
   */
  takeOver(r: Racer, ai: AiProfile) {
    r.spec = { ...r.spec, ai, remote: false };
    r.speedScale = ai.speed * this.classSpeed;
    r.world.teleport(r.kart.x, r.kart.y, r.kart.z);
  }

  /** A staggered two-wide grid behind the line. Racer 0 starts at the back. */
  private placeOnGrid() {
    const n = this.opts.gridSize ?? this.racers.length;
    const back = this.opts.gridBack ?? 9;
    const half = this.path.def.width / 2;
    this.racers.forEach((r, index) => {
      const i = r.spec.gridSlot ?? index;
      // index 0 is last on the grid; the rest fill in ahead of it
      const row = n - 1 - i;
      const s = this.path.wrap(this.startS - back - row * 7);
      const side = n === 1 ? 0 : row % 2 === 0 ? -1 : 1;
      const f = this.path.frameAt(s);
      const lat = side * half * 0.4;
      const x = f.x + f.rx * lat;
      const z = f.z + f.rz * lat;
      Object.assign(r.kart, createKartState(x, z, this.path.yawAt(s)));
      r.world.teleport(x, 0, z);
      r.proj = this.path.project(x, z);
      this.snapshot(r);
    });
  }

  /** Rampage: karts start in pairs, side by side, spread evenly round the lap; yours is on the start line. */
  private spreadRivals() {
    const { pack } = RAMPAGE;
    const packs = Math.ceil(this.racers.length / pack);
    this.racers.forEach((r, i) => {
      const slot = i % pack;
      const s = this.path.wrap(this.startS - 4 + (Math.floor(i / pack) * this.path.length) / packs);
      const f = this.path.frameAt(s);
      // a CPU pair starts in its own lane, you and your partner either side of the middle
      const lat = i < pack ? (slot ? 5 : -5) : r.spec.ai?.lateralBias ?? 0;
      const x = f.x + f.rx * lat;
      const z = f.z + f.rz * lat;
      Object.assign(r.kart, createKartState(x, z, this.path.yawAt(s)));
      r.world.teleport(x, 0, z);
      r.proj = this.path.project(x, z);
      this.snapshot(r);
    });
  }

  private snapshot(r: Racer) {
    r.prev.x = r.kart.x;
    r.prev.y = r.kart.y;
    r.prev.z = r.kart.z;
    r.prev.yaw = r.kart.yaw;
  }

  /** Seconds relative to GO (negative during the countdown). */
  get sinceGo(): number {
    const race = this.racers[0]!.race;
    return race.phase === 'countdown' ? -race.countdown : race.raceTime;
  }

  /** Record a press of accelerate for a rocket start. */
  pressStart(racer: Racer) {
    racer.start.press(this.sinceGo);
  }

  /**
   * Advance one fixed step. `playerInput` drives the player (or null to let
   * the autopilot drive them, e.g. on the title screen or after the finish).
   */
  step(dt: number, playerInput: KartInput | null): SimEvent[] {
    const events: SimEvent[] = [];
    const countdown = this.racers[0]!.race.phase === 'countdown';
    this.time += dt;

    for (const r of this.racers) {
      // a live rival's pose comes from the network
      if (r.spec.remote) continue;
      this.snapshot(r);
      // Rampage: a wreck tumbles to a stop, a knocked kart slides with the shove
      if (this.rampage && (r.wreck > 0 || r.knocked > 0)) {
        this.slide(r, dt, events);
        continue;
      }
      if (r.spec.ai && countdown) this.aiStartPress(r);
      const human = !countdown && !r.spec.ai && !!playerInput && r.finishTime === null;
      const input = countdown
        ? NO_INPUT
        : !human
          ? this.aiInput(r)
          : this.opts.easy
            ? easySteer(this.path, r.kart, r.proj, playerInput!)
            : playerInput!;
      r.lastInput = input;
      r.givenInput = human ? playerInput! : input;
      const k = r.kart;
      // a fresh press of the item button fires one stored boost; a quick
      // second or third tap chains it into a stronger x2 / x3 boost
      const itemPressed = !!input.item && !r.itemHeld;
      r.itemHeld = !!input.item;
      r.comboTimer = Math.max(0, r.comboTimer - dt);
      if (itemPressed && r.items > 0 && r.finishTime === null) {
        r.items--;
        const level = r.comboTimer > 0 && r.comboLevel < 3 ? r.comboLevel + 1 : 1;
        r.comboLevel = level;
        r.comboTimer = level < 3 ? ITEM_RULES.comboWindow : 0;
        const strength = ITEM_RULES.comboStrength[level - 1]!;
        addBoost(k, Math.min(ITEM_RULES.maxStack, Math.max(0, k.boostTime) + ITEM_RULES.boost), strength);
        events.push({ racer: r.index, kind: 'item', e: 'use', level });
        events.push({ racer: r.index, kind: 'kart', e: { type: 'boost', source: 'item', duration: ITEM_RULES.boost } });
      }
      const half = this.path.def.width / 2;
      const surface = this.opts.surfaceAt ? this.opts.surfaceAt(k.x, k.z) : Math.abs(r.proj.lateral) <= half + 0.6 ? 'road' : 'grass';
      const kartEvents = stepKart(k, input, { surface, onBoostPad: onBoostPad(this.pads, k.x, k.z), speedScale: r.speedScale }, dt);
      for (const e of kartEvents) events.push({ racer: r.index, kind: 'kart', e });
      const desired = { x: k.vx * dt, y: k.vy * dt, z: k.vz * dt };
      const res = r.world.move(desired);
      const impact = applyResolvedMovement(k, desired, res.moved, res.grounded, dt, res.wallNormal, this.opts.easy ? EASY_RULES.wallKeep : 0);
      if (impact > 6) events.push({ racer: r.index, kind: 'bump', impact, withKart: false });
      if (this.rampage && res.wallNormal) this.wallCredit(r, impact, dt, events);
      // Rampage rivals don't glance off walls, or they'd slide away before they wreck
      if (res.wallNormal && !(this.rampage && r.spec.ai)) this.glance(r, res.wallNormal, dt);
      this.checkStuck(r, dt, events);
    }

    this.collideKarts(dt, events);
    this.updateBoxes(dt, events);

    for (const r of this.racers) {
      const prevS = r.proj.s;
      r.proj = this.path.project(r.kart.x, r.kart.z, r.proj.index);
      for (const e of r.race.update(dt, prevS, r.proj.s)) {
        events.push({ racer: r.index, kind: 'race', e });
        if (e.type === 'finish') r.finishTime = r.race.raceTime;
      }
      const start = r.start.result(this.sinceGo);
      if (start) {
        if (start.grade === 'early') r.kart.stallTime = start.stall;
        else if (start.boost > 0) addBoost(r.kart, start.boost);
        events.push({ racer: r.index, kind: 'start', e: start });
      }
    }

    this.updatePlaces();
    this.paceRivals();
    if (this.rampage) this.keepPairs(dt);
    if (this.rampage) this.rampageClock(dt, events);
    return events;
  }

  /** Rampage: a wrecked or knocked kart isn't driven; it keeps its momentum with some drag. */
  private slide(r: Racer, dt: number, events: SimEvent[]) {
    const k = r.kart;
    r.lastInput = NO_INPUT;
    r.givenInput = NO_INPUT;
    const wrecked = r.wreck > 0;
    if (wrecked) {
      r.wreck = Math.max(0, r.wreck - dt);
      k.vx *= RAMPAGE.wreckKeep;
      k.vz *= RAMPAGE.wreckKeep;
    } else {
      r.knocked = Math.max(0, r.knocked - dt);
      // no drag while you're pushing it, or it would slip off behind you
      if (this.time - r.hitAt > RAMPAGE.grindWindow) {
        k.vx *= RAMPAGE.slideKeep;
        k.vz *= RAMPAGE.slideKeep;
      }
    }
    k.boostTime = 0;
    k.boostPower = 0;
    k.driftDir = 0;
    k.driftLevel = 0;
    k.driftCharge = 0;
    if (wrecked) {
      // flung through the air: it sails over the walls, then respawns
      k.x += k.vx * dt;
      k.z += k.vz * dt;
      r.world.teleport(k.x, 0, k.z);
      if (r.wreck === 0) this.respawn(r, events);
      return;
    }
    const desired = { x: k.vx * dt, y: 0, z: k.vz * dt };
    const res = r.world.move(desired);
    const impact = applyResolvedMovement(k, desired, res.moved, res.grounded, dt, res.wallNormal);
    if (res.wallNormal) this.wallCredit(r, impact, dt, events);
  }

  /** Rampage: a rival you just hit meets a barrier hard enough: wrecked. */
  private wallCredit(r: Racer, impact: number, dt: number, events: SimEvent[]) {
    if (!r.spec.ai || r.wreck > 0 || r.hitBy < 0) return;
    const since = this.time - r.hitAt;
    // ground against it by you: any touch will do. Shoved a moment ago: it has to hit it hard enough
    if (since > RAMPAGE.grindWindow && (since > RAMPAGE.creditWindow || impact < RAMPAGE.wallSpeed)) return;
    this.takedown(r, r.hitBy, 'wall', dt, events);
  }

  /** Rampage: `victim` is wrecked by racer `by`; the chain, score, time on the clock and a stored boost. */
  private takedown(victim: Racer, by: number, how: TakedownKind, dt: number, events: SimEvent[]) {
    const st = this.rampage!;
    if (st.ended || victim.wreck > 0) return;
    const chain = nextChain(st, this.time);
    st.chain = chain;
    st.bestChain = Math.max(st.bestChain, chain);
    st.lastAt = this.time;
    const points = chain * (st.frenzy ? RAMPAGE.frenzyPoints : 1);
    st.score += points;
    st.takedowns++;
    // overtime buys no time: each takedown leaves less for the next
    const bonus = st.overtime ? 0 : timeBonus(st.takedowns);
    st.added += Math.round(bonus / dt);
    if (st.overtime) st.window = Math.max(0, st.window - RAMPAGE.overtimeShrink);
    victim.wreck = RAMPAGE.respawn;
    victim.knocked = 0;
    victim.hitBy = -1;
    victim.stuckTime = 0;
    const hunter = this.racers[by]!;
    hunter.items = Math.min(ITEM_RULES.maxItems, hunter.items + 1);
    // the wreck is light: it flies off faster than you were going, straight out from the hit
    const h = hunter.kart;
    const v = victim.kart;
    const dx = v.x - h.x;
    const dz = v.z - h.z;
    const d = Math.max(1e-6, hypot(dx, dz));
    v.vx = h.vx * RAMPAGE.launch + (dx / d) * RAMPAGE.launchSide;
    v.vz = h.vz * RAMPAGE.launch + (dz / d) * RAMPAGE.launchSide;
    // ...and you keep going, faster
    addBoost(h, RAMPAGE.takedownBoost);
    events.push({ racer: victim.index, kind: 'takedown', by, chain, how, points, bonus });
  }

  /** Rampage: the other kart of a CPU kart's pair, or null if it's you or wrecked. */
  private partnerOf(r: Racer): Racer | null {
    const p = this.racers[r.index % 2 ? r.index - 1 : r.index + 1];
    return p && p.spec.ai && p.wreck === 0 ? p : null;
  }

  /** Metres from `b` to `a` along the lap, the short way (+ = `a` ahead). */
  private aheadBy(a: number, b: number): number {
    const L = this.path.length;
    const d = this.path.wrap(a - b);
    return d > L / 2 ? d - L : d;
  }

  /** Rampage: the kart behind in a pair pushes on and the one ahead eases off, so they stay side by side; all of them speed up as the run goes on. */
  private keepPairs(dt: number) {
    const traffic = trafficSpeed(this.rampage!, dt);
    for (const r of this.racers) {
      if (!r.spec.ai) continue;
      const mate = this.partnerOf(r);
      const gap = mate ? this.aheadBy(mate.proj.s, r.proj.s) : 0;
      const nudge = Math.abs(gap) > RAMPAGE.pairRange ? 0 : Math.max(-RAMPAGE.pairNudge, Math.min(RAMPAGE.pairNudge, gap * RAMPAGE.pairPull));
      r.speedScale = r.spec.ai.speed * (1 + nudge) * traffic * this.classSpeed;
    }
  }

  /** Where a wreck comes back: beside its partner if that's up the road from you, else the emptiest spot there. */
  private respawnSpot(r: Racer): number {
    const from = (this.player ?? this.racers[0]!).proj.s;
    const { respawnAhead, respawnSpan } = RAMPAGE;
    const mate = this.partnerOf(r);
    if (mate) {
      const ahead = this.path.wrap(mate.proj.s - from);
      if (ahead >= respawnAhead && ahead <= respawnAhead + respawnSpan) return mate.proj.s;
    }
    let best = from + respawnAhead;
    let bestRoom = -1;
    for (let d = 0; d <= respawnSpan; d += 6) {
      const s = from + respawnAhead + d;
      let room = Infinity;
      for (const o of this.racers) {
        if (o === r || o.wreck > 0) continue;
        room = Math.min(room, Math.abs(this.aheadBy(o.proj.s, s)));
      }
      if (room > bestRoom) {
        bestRoom = room;
        best = s;
      }
    }
    return this.path.wrap(best);
  }

  /** Back on the road ahead of the player, rolling, in its own lane. */
  private respawn(r: Racer, events: SimEvent[]) {
    const s = this.respawnSpot(r);
    const f = this.path.frameAt(s);
    const lat = r.spec.ai?.lateralBias ?? 0;
    const x = f.x + f.rx * lat;
    const z = f.z + f.rz * lat;
    const yaw = this.path.yawAt(s);
    Object.assign(r.kart, createKartState(x, z, yaw));
    const v = TUNING.maxSpeed * r.speedScale * RAMPAGE.respawnSpeed;
    r.kart.vx = sin(yaw) * v;
    r.kart.vz = cos(yaw) * v;
    r.kart.pedal = 1;
    r.world.teleport(x, 0, z);
    r.proj = this.path.project(x, z);
    r.hitBy = -1;
    this.snapshot(r);
    events.push({ racer: r.index, kind: 'respawn' });
  }

  /** Rampage: run the clock after GO, into the frenzy and overtime; at the end the player's kart is handed to the autopilot. */
  private rampageClock(dt: number, events: SimEvent[]) {
    const st = this.rampage!;
    const p = this.player;
    // not on the GO step itself: race time starts counting on the step after
    if (st.ended || !p || p.race.phase !== 'racing' || p.race.raceTime === 0) return;
    st.steps++;
    const left = stepsLeft(st, dt);
    if (!st.frenzy && left * dt <= RAMPAGE.frenzyAt) {
      st.frenzy = true;
      events.push({ racer: p.index, kind: 'frenzy' });
    }
    if (st.steps * dt < RAMPAGE.maxSeconds) {
      if (left > 0) return;
      if (chainLeft(st, this.time) > 0) {
        if (!st.overtime) events.push({ racer: p.index, kind: 'overtime' });
        st.overtime = true;
        return;
      }
    }
    st.ended = true;
    p.finishTime = p.race.raceTime;
    events.push({ racer: p.index, kind: 'rampageEnd', score: st.score });
  }

  /** Facing into a barrier: swing the heading along it, toward the way the track runs. */
  private glance(r: Racer, n: { x: number; z: number }, dt: number) {
    const k = r.kart;
    const facing = sin(k.yaw) * n.x + cos(k.yaw) * n.z;
    if (facing >= 0) return;
    const f = this.path.frameAt(r.proj.s);
    const side = n.z * f.tx - n.x * f.tz >= 0 ? 1 : -1;
    const target = atan2(side * n.z, -side * n.x);
    const diff = atan2(sin(target - k.yaw), cos(target - k.yaw));
    const step = GLANCE.turn * Math.max(GLANCE.min, -facing) * dt;
    k.yaw += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
  }

  /** Count time spent stopped mid-race; past `UNSTICK.seconds`, back to the middle of the road. */
  private checkStuck(r: Racer, dt: number, events: SimEvent[]) {
    const k = r.kart;
    const racing = r.race.phase === 'racing' && r.finishTime === null && !this.opts.surfaceAt;
    if (!racing || hypot(k.vx, k.vz) >= UNSTICK.speed) {
      r.stuckTime = 0;
      return;
    }
    r.stuckTime += dt;
    if (r.stuckTime < UNSTICK.seconds) return;
    r.stuckTime = 0;
    const s = this.path.project(k.x, k.z, r.proj.index).s;
    const f = this.path.frameAt(s);
    Object.assign(k, createKartState(f.x, f.z, this.path.yawAt(s)));
    r.world.teleport(f.x, 0, f.z);
    // no smear across the jump when drawn
    this.snapshot(r);
    events.push({ racer: r.index, kind: 'unstick' });
  }

  /** Boxes come back after a while; karts with room for one take it. */
  private updateBoxes(dt: number, events: SimEvent[]) {
    const R = ITEM_RULES.pickupRadius;
    this.boxes.forEach((b, i) => {
      if (b.respawn > 0) {
        b.respawn = Math.max(0, b.respawn - dt);
        return;
      }
      for (const r of this.racers) {
        const k = r.kart;
        if (Math.abs(k.x - b.x) > R || Math.abs(k.z - b.z) > R || hypot(k.x - b.x, k.z - b.z) > R) continue;
        // full up (or finished): drive straight through and leave it for someone else
        if (r.ghostly || r.wreck > 0 || r.items >= ITEM_RULES.maxItems || r.finishTime !== null) continue;
        // Rampage: the boxes are the player's ammo
        if (this.rampage && r.spec.ai) continue;
        r.items++;
        b.respawn = this.opts.boxRespawn ?? ITEM_RULES.respawn;
        events.push({ racer: r.index, kind: 'item', e: 'pickup', box: i });
        break;
      }
    });
  }

  /**
   * Whether an AI driver should fire a stored boost now. Good drivers wait
   * for a clear run (no real bend for the length of the boost); poor ones
   * fire on any loosely straight bit. Public so tests can let a scripted
   * player use items the same way.
   */
  wantsItem(r: Racer, skill: number): boolean {
    // mid-boost, wait, unless full (else the next box is wasted)
    if (r.items === 0 || r.race.phase !== 'racing' || (r.kart.boostTime > 0.15 && r.items < ITEM_RULES.maxItems)) return false;
    const v = Math.max(10, r.kart.vx * sin(r.kart.yaw) + r.kart.vz * cos(r.kart.yaw));
    const reach = v * ITEM_RULES.boost * (0.6 + 0.9 * skill) + 10;
    // full up: use one rather than waste the next box
    const full = r.items >= ITEM_RULES.maxItems;
    // full and boxes just ahead (always on a gentle stretch): fire now and refill
    if (full && this.boxes.some((b) => b.respawn === 0 && this.path.wrap(b.s - r.proj.s) < 30)) return true;
    return this.clearRun(r, reach, 1 / (full ? 35 : 25 + 75 * skill));
  }

  /** No bend tighter than `maxCurv` for the next `reach` metres. */
  private clearRun(r: Racer, reach: number, maxCurv: number): boolean {
    const n = this.path.samples.length;
    const step = this.path.length / n;
    for (let d = 0; d <= reach; d += step * 2) {
      if (Math.abs(curvatureAhead(this.path, r.proj.s, d, step)) > maxCurv) return false;
    }
    return true;
  }

  /** The nearest box ahead worth steering for, as a lateral offset (or null). */
  private boxTarget(r: Racer): number | null {
    if (r.items >= ITEM_RULES.maxItems) return null;
    let best: number | null = null;
    let bestCost = Infinity;
    for (const b of this.boxes) {
      if (b.respawn > 0.6) continue;
      const ahead = this.path.wrap(b.s - r.proj.s);
      if (ahead < 8 || ahead > 45) continue;
      const cost = Math.abs(b.lateral - r.proj.lateral) + ahead * 0.1;
      if (cost < bestCost) {
        bestCost = cost;
        best = b.lateral;
      }
    }
    return best;
  }

  /** Circle-vs-circle pushes between karts, with a little bounce. */
  private collideKarts(dt: number, events: SimEvent[]) {
    const rs = this.racers;
    const player = this.rampage ? this.player : undefined;
    for (let i = 0; i < rs.length; i++) {
      if (rs[i]!.ghostly || rs[i]!.wreck > 0) continue;
      for (let j = i + 1; j < rs.length; j++) {
        if (rs[j]!.ghostly || rs[j]!.wreck > 0) continue;
        const a = rs[i]!.kart;
        const b = rs[j]!.kart;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (Math.abs(dx) > RAMPAGE.reach || Math.abs(dz) > RAMPAGE.reach) continue;
        // Rampage: your hits reach a little further and you never get pushed back by a CPU kart,
        // so you can lean on one and grind it along
        const heavy = this.rampage ? this.heavySide(player, rs[i]!, rs[j]!) : 0;
        const contact = heavy ? RAMPAGE.reach : KART_CONTACT;
        const d = hypot(dx, dz);
        if (d >= contact || d < 1e-6) continue;
        const nx = dx / d;
        const nz = dz / d;
        const push = contact - d;
        // CPU races: harder rivals make you give way, Easy ones move over themselves
        const tilt = heavy ? 0 : shoveOn(rs[i]!, rs[j]!) - shoveOn(rs[j]!, rs[i]!);
        const pa = heavy === 1 ? 0 : heavy === 2 ? push : (push / 2) * (1 + tilt);
        const pb = push - pa;
        a.x -= nx * pa;
        a.z -= nz * pa;
        b.x += nx * pb;
        b.z += nz * pb;
        rs[i]!.world.teleport(a.x, a.y, a.z);
        rs[j]!.world.teleport(b.x, b.y, b.z);
        // exchange the closing part of the velocity, keeping a little bounce
        const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (closing > 0) {
          const jImpulse = (closing * (1 + (heavy ? RAMPAGE.grindBounce : 0.3))) / 2;
          // Rampage: CPU karts are light, so the rival takes all of the shove and you lose no speed
          const ja = jImpulse * (heavy === 1 ? 0 : heavy === 2 ? 2 : 1 + tilt);
          const jb = jImpulse * (heavy === 1 ? 2 : heavy === 2 ? 0 : 1 - tilt);
          a.vx -= ja * nx;
          a.vz -= ja * nz;
          b.vx += jb * nx;
          b.vz += jb * nz;
          if (closing > 3) {
            events.push({ racer: i, kind: 'bump', impact: closing, withKart: true });
            events.push({ racer: j, kind: 'bump', impact: closing, withKart: true });
          }
        }
        if (heavy) this.hitCredit(rs[i]!, rs[j]!, closing, dt, events);
      }
    }
  }

  /** Rampage: 1 if `a` is the player hitting a CPU kart `b`, 2 the other way round, 0 otherwise. */
  private heavySide(p: Racer | undefined, a: Racer, b: Racer): 0 | 1 | 2 {
    if (a === p && b.spec.ai) return 1;
    if (b === p && a.spec.ai) return 2;
    return 0;
  }

  /**
   * Rampage: the player hit a rival. Flat out on a boost it's wrecked; slower,
   * a side hit sends it sliding towards the wall and one from behind leaves it
   * on your bumper, to be ground into one.
   */
  private hitCredit(a: Racer, b: Racer, closing: number, dt: number, events: SimEvent[]) {
    const p = this.player;
    if (!p || this.rampage!.ended) return;
    const victim = a === p ? b : b === p ? a : null;
    if (!victim?.spec.ai) return;
    const you = p.kart;
    const v = victim.kart;
    if (closing >= RAMPAGE.spinSpeed && you.boostTime > 0 && hypot(you.vx, you.vz) >= TUNING.maxSpeed * TUNING.boostSpeedFactor * RAMPAGE.ramShare) {
      this.takedown(victim, p.index, 'spin', dt, events);
      return;
    }
    victim.hitBy = p.index;
    victim.hitAt = this.time;
    // how much of the hit points across your kart: + = it's on your right
    const rx = -cos(you.yaw);
    const rz = sin(you.yaw);
    const dx = v.x - you.x;
    const dz = v.z - you.z;
    const across = (dx * rx + dz * rz) / Math.max(1e-6, hypot(dx, dz));
    const side = closing * Math.abs(across);
    if (Math.abs(across) >= RAMPAGE.sideShare && side >= RAMPAGE.shoveMin) {
      // sent sliding sideways, off your bumper; its speed along the road stays
      const out = across > 0 ? 1 : -1;
      const now = (v.vx - you.vx) * rx * out + (v.vz - you.vz) * rz * out;
      const add = Math.max(0, Math.min(RAMPAGE.shoveMax, side * RAMPAGE.shoveGain) - now);
      v.vx += rx * out * add;
      v.vz += rz * out * add;
      victim.knocked = Math.max(victim.knocked, RAMPAGE.shoveSlide);
      return;
    }
    victim.knocked = Math.max(victim.knocked, RAMPAGE.knocked);
    // bumpers locked: it's dragged along with you
    v.vx += (you.vx - v.vx) * RAMPAGE.grindGrip;
    v.vz += (you.vz - v.vz) * RAMPAGE.grindGrip;
  }

  /** Distance covered in the race so far, for ordering. */
  progress(r: Racer): number {
    const L = this.path.length;
    if (r.finishTime !== null) return r.race.config.laps * L + 1e6 - r.finishTime;
    let into = this.path.wrap(r.proj.s - this.startS);
    // still behind the line on the grid
    if (r.race.lap === 1 && r.race.nextCheckpoint === 1 && into > L / 2) into -= L;
    return (r.race.lap - 1) * L + into;
  }

  private updatePlaces() {
    const at = this.racers.map((r) => this.progress(r));
    const order = [...this.racers].sort((a, b) => at[b.index]! - at[a.index]!);
    order.forEach((r, i) => (r.place = i + 1));
  }

  /** Racers in finishing / current order. */
  standings(): Racer[] {
    return [...this.racers].sort((a, b) => a.place - b.place);
  }

  /** CPU top speeds that change during a race: a fast starter fades, and on Easy the pack waits for you. */
  private paceRivals() {
    const p = this.opts.rubberBand ? this.player : undefined;
    const mine = p ? this.progress(p) : 0;
    const total = this.opts.laps * this.path.length;
    for (const r of this.racers) {
      const ai = r.spec.ai;
      if (!ai || (!p && !ai.fade)) continue;
      const at = this.progress(r);
      let speed = ai.speed;
      if (ai.fade) speed *= 1 + ai.fade * (1 - 2 * Math.max(0, Math.min(1, at / total)));
      if (p) {
        // never faster than your kart, and never shown as an assist
        const E = EASY_PACK;
        const done = Math.max(0, Math.min(1, mine / (total * E.behindBy)));
        const slot = (r.index - this.racers.length / 2) * E.spread;
        const gap = at - mine - slot - (E.slack + (E.slackEnd - E.slack) * done); // + = further ahead than it should be
        const adj = gap > 0
          ? -Math.min(E.ease, gap * (E.ease / E.easeOver))
          : Math.min(E.push, -gap * (E.push / E.pushOver));
        speed = Math.min(0.98, speed + adj);
      }
      r.speedScale = speed * this.classSpeed;
    }
  }

  /** Easy, near the end, ahead of you: is this rival in the middle of a slip-up? */
  private slipping(r: Racer): boolean {
    const p = this.opts.rubberBand && r.spec.ai ? this.player : undefined;
    if (!p || r.place > p.place || p.finishTime !== null || r.race.phase !== 'racing') return false;
    if (this.progress(r) < EASY_PACK.slipFrom * this.opts.laps * this.path.length) return false;
    return sin(this.time * 0.8 + r.seed * 2.3) > 0.4;
  }

  private aiInput(r: Racer): KartInput {
    // the player's kart on autopilot (?bot, or after the finish) drives like a good rival
    return this.driveLike(r, r.spec.ai ?? { itemSkill: 1 });
  }

  /**
   * What an AI driver with these habits would do in racer `r`'s seat: follow
   * its line (with a slow wander, so rivals don't drive in single file), line
   * up with boost boxes if it's good enough, and fire stored boosts.
   * Public so tests and the lab scripts can drive the player the same way.
   */
  driveLike(r: Racer, ai: DriverHabits): KartInput {
    const skill = ai.itemSkill ?? 0;
    // skilled drivers chain stored boosts into a combo while the window is open
    const chain = (skill >= 0.7 || !!ai.hoard) && r.comboTimer > 0 && r.items > 0 && r.race.phase === 'racing';
    const item = (chain || (ai.hoard ? this.hoarded(r) : this.wantsItem(r, skill))) && !r.itemHeld;
    const wander = sin(this.time * 0.23 + r.seed * 2.1) * (ai.wander ?? 0);
    let lateralBias = (ai.lateralBias ?? 0) + wander;
    let bendBias = ai.bendBias;
    // somewhere particular to be across the road: beside or in front of you first, else a boost box
    const spot = this.dodgeOrPress(r, ai) ?? (ai.pass ? this.passing(r) : null) ?? (skill >= 0.5 ? this.boxTarget(r) : null);
    if (spot !== null) {
      const cut = ai.cornerCut ?? 0.9;
      const aimS = r.proj.s + 6 + Math.max(0, r.kart.vz * cos(r.kart.yaw) + r.kart.vx * sin(r.kart.yaw)) * 0.4;
      lateralBias = spot - lineLateralAt(this.path, racingLine(this.path), aimS) * cut;
      bendBias = 0;
    }
    if (this.slipping(r)) {
      const wide = lateralBias + (r.index % 2 ? 1 : -1) * EASY_PACK.slipWide;
      return { ...autopilot(r.kart, this.path, r.proj.s, { ...ai, lateralBias: wide, throttle: EASY_PACK.slipThrottle }), item: false };
    }
    const input = { ...autopilot(r.kart, this.path, r.proj.s, { ...ai, lateralBias, bendBias }), item };
    return (ai.lean ?? 0) < 0 && this.onYourBumper(r) ? { ...input, throttle: 0, item: false } : input;
  }

  /** A polite rival right behind you, faster than you and not yet clear to one side. */
  private onYourBumper(r: Racer): boolean {
    const p = this.player;
    if (!p || p === r || p.finishTime !== null || r.race.phase !== 'racing') return false;
    const ahead = this.aheadBy(p.proj.s, r.proj.s);
    return ahead > 0 && ahead < HABITS.politeLift && Math.abs(p.proj.lateral - r.proj.lateral) < HABITS.passWidth
      && hypot(r.kart.vx, r.kart.vz) > hypot(p.kart.vx, p.kart.vz);
  }

  /** A hoarder's moment: all three boosts, late in the lap, and a clear road. */
  private hoarded(r: Racer): boolean {
    if (r.items < ITEM_RULES.maxItems || r.race.phase !== 'racing' || r.kart.boostTime > 0.15) return false;
    if (this.path.wrap(r.proj.s - this.startS) < HABITS.hoardFrom * this.path.length) return false;
    return this.clearRun(r, 55, 1 / 60);
  }

  /** Catching a kart in the same lane: which side to go by on (null = the road is clear). */
  private passing(r: Racer): number | null {
    if (r.race.phase !== 'racing' || r.finishTime !== null) return null;
    const H = HABITS;
    const v = hypot(r.kart.vx, r.kart.vz);
    let near: number = H.passTo;
    let block: Racer | null = null;
    for (const o of this.racers) {
      if (o === r || o.ghostly || Math.abs(o.proj.lateral - r.proj.lateral) > H.passWidth) continue;
      const ahead = this.aheadBy(o.proj.s, r.proj.s);
      if (ahead < H.passFrom || ahead >= near || hypot(o.kart.vx, o.kart.vz) > v - 0.5) continue;
      near = ahead;
      block = o;
    }
    if (!block) return null;
    const at = block.proj.lateral;
    // the side it's already on, unless that's off the road
    const room = this.path.def.width / 2 - 2.5;
    let side = r.proj.lateral >= at ? 1 : -1;
    if (Math.abs(at + side * H.passBy) > room) side = -side;
    return at + side * H.passBy;
  }

  /** Racing you wheel to wheel: where across the road a CPU kart wants to be because of you (null = not bothered). */
  private dodgeOrPress(r: Racer, ai: DriverHabits): number | null {
    if (!ai.lean && !ai.block) return null;
    const p = this.player;
    if (!p || p === r || p.finishTime !== null || r.race.phase !== 'racing') return null;
    const H = HABITS;
    const ahead = this.aheadBy(p.proj.s, r.proj.s); // + = you're ahead
    const across = p.proj.lateral - r.proj.lateral;
    const side = across >= 0 ? 1 : -1;
    const lean = ai.lean ?? 0;
    if (lean > 0 && Math.abs(ahead) < H.alongside && Math.abs(across) < H.leanReach) {
      return r.proj.lateral + (across + side * H.press) * lean;
    }
    if (lean < 0 && ahead > -H.alongside && ahead < H.politeFrom && Math.abs(across) < H.room) {
      // the side it's on, unless there's no road left there
      const edge = this.path.def.width / 2 - 2.5;
      const go = Math.abs(p.proj.lateral - side * H.room) > edge ? -side : side;
      return p.proj.lateral - go * H.room;
    }
    if (ai.block && ahead < -H.blockFrom && ahead > -H.blockTo) return r.proj.lateral + across * ai.block;
    return null;
  }

  /** AI rocket starts: good drivers usually nail them. */
  private aiStartPress(r: Racer) {
    if (r.start.pressed) return;
    const t = this.sinceGo;
    // deterministic per racer: decide once from the seed
    const roll = (sin(r.seed * 91.7) + 1) / 2;
    const target = roll < (r.spec.ai?.rocketStart ?? 0) ? -0.05 : -0.42;
    if (t >= target) this.pressStart(r);
  }
}
