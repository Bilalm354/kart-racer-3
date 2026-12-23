import { Color } from 'three';
import type { KartView } from '../render/kartModel';
import { load, save } from '../services/storage';
import type { KartState } from '../sim/kartPhysics';
import { chainLeft, RAMPAGE, stepsLeft } from '../sim/rampage';
import { RAMPAGE_RULES } from '../shared/trackRules';
import type { Racer, RaceSim, SimEvent } from '../sim/raceSim';
import { BONUS_MERGE, bonusText, clockFill, clockText, nextTarget, RAMPAGE_VIEW, takedownText, type Target, tumble } from './rampageView';
import type { TakedownPop } from './takedownPop';

/** What the HUD shows each frame. */
export interface RampageHud {
  score: number;
  chain: number;
  chainLeft: number;
  /** time left, or in overtime what the chain has left */
  clock: string;
  /** the bar under it, 0..1 */
  fill: number;
  /** under 10 s, or overtime: red clock, pulsing screen edge */
  low: boolean;
  /** points count double */
  frenzy: boolean;
  overtime: boolean;
  target: Target | null;
}

export interface RampageHost {
  sim(): RaceSim;
  player(): Racer;
  models(): readonly KartView[];
  reducedMotion(): boolean;
  /** the purple takedown callout */
  callout(text: string): void;
  crunch(chain: number): void;
  shake(amount: number): void;
  /** a particle at (x, y, z) moving (vx, vy, vz) */
  spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: Color, size: number, life: number): void;
  smoke(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: Color, size: number, life: number): void;
  /** grey a kart's dot on the track map while it's wrecked */
  mapWrecked(i: number, on: boolean): void;
  hud(h: RampageHud): void;
  /** DOUBLE POINTS!, OVERTIME! */
  announce(text: string): void;
  /** "+2 SEC", flying into the clock */
  bonus(text: string): void;
  /** a second gone in the last ones; `overtime` ticks higher */
  tick(overtime: boolean): void;
  /** faster music from the frenzy on */
  hurry(on: boolean): void;
  /** you went past your best (null) or someone on the board */
  passed(name: string | null): void;
}

/** Where this ruleset's local best lives (the Scrapyard is Rampage's only track). */
export const rampageBestKey = (trackId = 'scrapyard'): string => `pb:rampage:${trackId}:${RAMPAGE_RULES[trackId]?.ruleset ?? 'dev'}`;

/** What a run left behind, for the results. */
export interface RampageRun {
  score: number;
  takedowns: number;
  bestChain: number;
  /** how long it lasted, seconds */
  seconds: number;
  walls: number;
  best: number | null;
  newBest: boolean;
}

const SPARKS = [0xffd23f, 0xff8a1f, 0xffffff].map((c) => new Color(c));
const WRECK_SMOKE = new Color(0x3a3634);
const SLIDE_SMOKE = new Color(0xd8d2c8);

/**
 * The game's side of a Rampage (docs/rampage-plan.md): the sim keeps the
 * score; this turns its takedowns into callouts, a crunch and a
 * tumbling, smoking wreck, keeps the HUD and the local best. Render only:
 * nothing here feeds back into the sim, so a replay re-runs the same.
 */
export class RampageGlue {
  /** a Rampage is on screen */
  active = false;
  private walls = 0;
  /** takedowns since the chain last dropped */
  private streak = 0;
  /** racer index → time (this.clock) its respawn blink ends */
  private readonly blinks = new Map<number, number>();
  private clock = 0;
  private lastTick = 0;
  /** seconds won in the burst on show, and when its last takedown was */
  private won = 0;
  private wonAt = -1;
  /** the board's scores to chase, once loaded, and the one being chased */
  private board: readonly { name: string; score: number }[] = [];
  private startBest: number | null = null;
  private target: Target | null = null;

  constructor(private readonly host: RampageHost, private readonly bestKey: () => string, private readonly pop?: TakedownPop) {}

  /** A new run (or leaving one: `on` false). */
  begin(on: boolean) {
    this.active = on;
    this.walls = 0;
    this.streak = 0;
    this.blinks.clear();
    this.pop?.clear();
    this.lastTick = 0;
    this.won = 0;
    this.wonAt = -1;
    this.board = [];
    this.target = null;
    this.startBest = on ? this.best : null;
    this.host.hurry(false);
    this.host.bonus('');
  }

  /** The board to climb during this run (it loads while you drive). */
  setBoard(rows: readonly { name: string; score: number }[]) {
    this.board = rows;
    // someone already behind you when it loads wasn't passed just now
    this.target = null;
  }

  /** Each sim event; true once the run's time is up. */
  onEvent(e: SimEvent): boolean {
    if (!this.active) return false;
    const sim = this.host.sim();
    switch (e.kind) {
      case 'takedown': {
        const victim = sim.racers[e.racer];
        if (!victim || e.by !== this.host.player().index) return false;
        if (e.how === 'wall') this.walls++;
        // the chain level stops at x3, the streak counts on until the chain drops
        this.streak = e.chain === 1 ? 1 : this.streak + 1;
        this.host.callout(takedownText(this.streak, e.how));
        this.host.crunch(e.chain);
        this.host.shake(0.6 + e.chain * 0.15);
        this.host.mapWrecked(e.racer, true);
        this.burst(victim.kart, e.chain);
        const model = this.host.models()[e.racer];
        if (model) this.pop?.takedown(victim.kart, model.colors, e.chain, e.points);
        this.won = this.wonAt >= 0 && sim.time - this.wonAt < BONUS_MERGE ? this.won + e.bonus : e.bonus;
        this.wonAt = sim.time;
        if (e.bonus > 0) this.host.bonus(bonusText(this.won));
        return false;
      }
      case 'respawn':
        this.host.mapWrecked(e.racer, false);
        this.blinks.set(e.racer, this.clock + RAMPAGE_VIEW.blink);
        return false;
      case 'frenzy':
        this.host.announce('DOUBLE POINTS!');
        this.host.hurry(true);
        return false;
      case 'overtime':
        this.host.announce('OVERTIME!');
        return false;
      case 'rampageEnd':
        this.host.hurry(false);
        return true;
      default:
        return false;
    }
  }

  /** Sparks and a puff of smoke where the kart wrecked: more up a chain. */
  private burst(k: KartState, chain: number) {
    const n = 26 + chain * 14;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 6;
      this.host.spark(k.x, 0.8, k.z, Math.cos(a) * sp + k.vx * 0.3, 3 + Math.random() * 6, Math.sin(a) * sp + k.vz * 0.3, SPARKS[i % SPARKS.length]!, 0.25 + Math.random() * 0.2, 0.4 + Math.random() * 0.4);
    }
    for (let i = 0; i < 10; i++) {
      this.host.smoke(k.x + (Math.random() - 0.5) * 1.5, 0.6, k.z + (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 2, 1 + Math.random() * 1.5, (Math.random() - 0.5) * 2, WRECK_SMOKE, 1.4 + Math.random() * 0.8, 0.9 + Math.random() * 0.5);
    }
  }

  /** Sparks between you and any kart you're grinding along. */
  private grindSparks(sim: RaceSim, dt: number) {
    const you = this.host.player();
    for (const r of sim.racers) {
      if (r.wreck > 0 || r.hitBy !== you.index || sim.time - r.hitAt > RAMPAGE.grindWindow) continue;
      if (Math.random() > dt * 45) continue;
      const k = r.kart;
      this.host.spark((k.x + you.kart.x) / 2, 0.5, (k.z + you.kart.z) / 2, k.vx * 0.6 + (Math.random() - 0.5) * 6, 2 + Math.random() * 3, k.vz * 0.6 + (Math.random() - 0.5) * 6, SPARKS[Math.floor(Math.random() * SPARKS.length)]!, 0.2 + Math.random() * 0.15, 0.25 + Math.random() * 0.25);
    }
  }

  /** Tyre smoke off a kart you've knocked sideways, while it slides. */
  private slideSmoke(sim: RaceSim, dt: number) {
    const you = this.host.player();
    for (const r of sim.racers) {
      if (r.wreck > 0 || r.knocked <= 0 || r.hitBy !== you.index || Math.random() > dt * 40) continue;
      const k = r.kart;
      // only while it's going sideways, not while it's pushed along
      if (Math.abs(k.vx * Math.cos(k.yaw) - k.vz * Math.sin(k.yaw)) < 3) continue;
      this.host.smoke(k.x, 0.3, k.z, k.vx * 0.2, 0.8 + Math.random() * 0.6, k.vz * 0.2, SLIDE_SMOKE, 0.8 + Math.random() * 0.5, 0.5 + Math.random() * 0.3);
    }
  }

  /** Before a kart is drawn: a wreck hops and tumbles (the sim's kart stays flat). */
  adjustView(r: Racer, v: KartState) {
    if (!this.active || r.wreck <= 0) return;
    const t = tumble(r.wreck, r.index % 2 ? 1 : -1);
    v.y += t.y;
    v.yaw += t.yaw;
    v.grounded = false;
  }

  /** After the karts are placed: roll and pitch the wrecks, blink the respawns, smoke, the HUD. */
  render(dt: number, time: number) {
    this.clock = time;
    if (!this.active) return;
    const sim = this.host.sim();
    const models = this.host.models();
    if (dt > 0) {
      this.grindSparks(sim, dt);
      this.slideSmoke(sim, dt);
    }
    for (const r of sim.racers) {
      const m = models[r.index];
      if (!m) continue;
      if (r.wreck > 0) {
        const t = tumble(r.wreck, r.index % 2 ? 1 : -1);
        m.root.rotation.z = t.roll;
        m.root.rotation.x = t.pitch;
        // black smoke off the wreck
        if (dt > 0 && Math.random() < dt * 30) {
          this.host.smoke(m.root.position.x, m.root.position.y + 0.5, m.root.position.z, (Math.random() - 0.5) * 0.8, 1.5 + Math.random(), (Math.random() - 0.5) * 0.8, WRECK_SMOKE, 1 + Math.random() * 0.6, 1 + Math.random() * 0.4);
        }
      } else {
        m.root.rotation.z = 0;
        m.root.rotation.x = 0;
      }
      const until = this.blinks.get(r.index);
      if (until !== undefined) {
        const off = time < until && !this.host.reducedMotion() && Math.floor(time * 10) % 2 === 0;
        m.setVisible(!off);
        if (time >= until) this.blinks.delete(r.index);
      }
    }
    this.pop?.update(dt);
    const st = sim.rampage;
    if (!st) return;
    const chain = st.ended ? 0 : chainLeft(st, sim.time);
    const left = st.overtime ? chain : stepsLeft(st, 1 / 60) / 60;
    const low = !st.ended && left <= RAMPAGE.frenzyAt;
    // a tick each second near the end, two in overtime
    const tick = low ? Math.ceil(left * (st.overtime ? 2 : 1)) : 0;
    if (tick && tick !== this.lastTick && !st.ended) this.host.tick(st.overtime);
    this.lastTick = tick;
    // the points count as their "+N" lands in POINTS
    const score = st.score - (this.pop?.pending() ?? 0);
    this.host.hud({ score, chain: st.chain, chainLeft: chain, clock: clockText(left), fill: clockFill(left, st.overtime), low, frenzy: st.frenzy, overtime: st.overtime, target: this.chase(score) });
  }

  /** The score to beat next, saying so when you go past one. */
  private chase(score: number): Target | null {
    const next = nextTarget(score, this.startBest, this.board);
    if (this.target && score > this.target.score) this.host.passed(this.target.name);
    this.target = next;
    return next;
  }

  /** The run is over: the local best, and what to show. */
  finish(): RampageRun {
    const st = this.host.sim().rampage!;
    const key = this.bestKey();
    const best = load<number | null>(key, null);
    const newBest = st.score > 0 && (best === null || st.score > best);
    if (newBest) save(key, st.score);
    return { score: st.score, takedowns: st.takedowns, bestChain: st.bestChain, seconds: Math.round(st.steps / 60), walls: this.walls, best, newBest };
  }

  /** The local best score for this ruleset, or null. */
  get best(): number | null {
    return load<number | null>(this.bestKey(), null);
  }
}
