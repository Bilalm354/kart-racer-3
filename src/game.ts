import {
  Color, DirectionalLight, Fog, HemisphereLight, PCFSoftShadowMap, Scene, WebGLRenderer,
} from 'three';
import { Sound } from './audio/sound';
import { Input, isTouchDevice } from './core/input';
import { PhysicsWorld } from './core/physics';
import { ChaseCamera } from './render/chaseCamera';
import { DRIFT_COLORS, ParticleSystem, SkidMarks } from './render/effects';
import { KART_COLORS, KartModel } from './render/kartModel';
import { buildScenery, type Scenery } from './render/scenery';
import { autopilot } from './sim/autopilot';
import { GhostRecorder, ghostPoseAt, type GhostLap, type GhostPose } from './sim/ghost';
import {
  addBoost, applyResolvedMovement, createKartState, forwardSpeed, horizontalSpeed, NO_INPUT, stepKart, TUNING,
  type KartEvent, type KartInput, type KartState,
} from './sim/kartPhysics';
import { Race, type RaceEvent } from './sim/race';
import { START_BOOST, StartTimer, type StartResult } from './sim/startBoost';
import { createLeaderboard, cleanName } from './services/leaderboard';
import {
  load, loadPersonalBest, loadSettings, save, savePersonalBest, saveSettings,
  type PersonalBest, type Settings,
} from './services/storage';
import { buildTrack, onBoostPad, type BuiltTrack } from './track/buildTrack';
import { TrackPath, type Projection } from './track/trackPath';
import type { TrackDef } from './track/tracks';
import { $, UI } from './ui/ui';

const STEP = 1 / 60;
const MAX_STEPS = 5;
const CHECKPOINTS = 16;

type Mode = 'title' | 'race' | 'finished';

const params = new URLSearchParams(location.search);
/** ?bot lets the autopilot race (used by automated browser tests) */
const BOT = params.has('bot');

/**
 * Owns the scene, the simulation and the flow between screens.
 *
 * The simulation runs at a fixed 60 steps per second no matter the display's
 * refresh rate; rendering interpolates between the last two steps so 120 Hz
 * screens still look smooth.
 */
export class Game {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly chase = new ChaseCamera();
  private readonly sun: DirectionalLight;
  private readonly path: TrackPath;
  private readonly track: BuiltTrack;
  private readonly scenery: Scenery;
  private kartModel: KartModel;
  private readonly ghostModel: KartModel;
  private readonly sparks = new ParticleSystem(500, true);
  private readonly smoke = new ParticleSystem(300, false);
  private readonly skids = new SkidMarks();
  private readonly physics: PhysicsWorld;
  private readonly input = new Input();
  private readonly sound = new Sound();
  private readonly ui = new UI();
  private readonly leaderboard = createLeaderboard();
  private readonly touch = isTouchDevice();

  private kart: KartState;
  private prev = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly view: KartState;
  private proj: Projection;
  private race: Race | null = null;
  private mode: Mode = 'title';
  private paused = false;
  private settings: Settings;
  private pb: PersonalBest;
  private ghostLap: GhostLap | null;
  private readonly recorder = new GhostRecorder();
  private readonly startTimer = new StartTimer();
  private readonly ghostPose: GhostPose = { x: 0, y: 0, z: 0, yaw: 0, drift: 0 };
  private readonly ghostView = createKartState();
  private lastInput: KartInput = NO_INPUT;

  private accumulator = 0;
  private lastFrame = 0;
  private time = 0;
  private wrongWay = 0;
  private hintTimer = 0;
  private finishTimer = 0;
  private lastResult: { totalMs: number; lapTimes: number[] } | null = null;
  private frameTimes: number[] = [];
  private pixelRatio = 1;
  private readonly startS: number;

  constructor(canvas: HTMLCanvasElement, private readonly def: TrackDef) {
    this.settings = loadSettings();
    this.pb = loadPersonalBest(def.id);
    this.ghostLap = load<GhostLap | null>(`ghost:${def.id}`, null);

    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.applyQuality();

    // World
    this.path = new TrackPath(def);
    this.startS = def.startAt * this.path.length;
    this.scene.fog = new Fog(def.palette.horizon, 180, 720);
    this.scene.background = new Color(def.palette.horizon);

    const hemi = new HemisphereLight(0xdff3ff, 0x5c8a3a, 1.9);
    this.sun = new DirectionalLight(0xfff1d6, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.touch ? 1024 : 2048, this.touch ? 1024 : 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 300;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(hemi, this.sun, this.sun.target);

    this.track = buildTrack(this.path);
    this.scenery = buildScenery(this.path, this.touch || this.settings.quality === 'low');
    this.scene.add(this.scenery.group, this.track.group, this.skids.mesh, this.sparks.points, this.smoke.points);

    this.kartModel = new KartModel(KART_COLORS[this.settings.kartColor] ?? KART_COLORS[0]!);
    this.ghostModel = new KartModel({ body: 0xffffff, accent: 0xbfe6ff, helmet: 0xffffff }, true);
    this.ghostModel.setVisible(false);
    this.scene.add(this.kartModel.root, this.ghostModel.root);

    this.physics = new PhysicsWorld(this.track.walls);
    this.kart = createKartState();
    this.view = createKartState();
    this.proj = { s: 0, lateral: 0, index: 0 };
    this.placeOnGrid();

    this.bindUi();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'race' && !this.paused) this.setPaused(true);
    });

    if (params.has('test')) (window as unknown as { __game: Game }).__game = this;
  }

  // ---------------------------------------------------------------- setup

  private applyQuality() {
    const dpr = window.devicePixelRatio || 1;
    const q = this.settings.quality;
    const cap = q === 'low' ? 1 : q === 'high' ? 2 : this.touch ? 1.75 : 2;
    this.pixelRatio = Math.min(dpr, cap);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.shadowMap.enabled = q !== 'low';
    this.resize();
  }

  private resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.chase.resize(w, h);
    const px = h * this.renderer.getPixelRatio();
    this.sparks.setViewportHeight(px);
    this.smoke.setViewportHeight(px);
  }

  private placeOnGrid() {
    const s = this.path.wrap(this.startS - 9);
    const f = this.path.frameAt(s);
    Object.assign(this.kart, createKartState(f.x, f.z, this.path.yawAt(s)));
    this.physics.teleport(f.x, 0, f.z);
    this.proj = this.path.project(f.x, f.z);
    this.snapshot();
    this.skids.clear();
    this.chase.snap();
  }

  private snapshot() {
    this.prev.x = this.kart.x;
    this.prev.y = this.kart.y;
    this.prev.z = this.kart.z;
    this.prev.yaw = this.kart.yaw;
  }

  private bindUi() {
    const ui = this.ui;
    document.body.classList.toggle('is-touch', this.touch);
    this.input.attachTouch(ui.touch);
    this.input.onPause = () => {
      if (this.mode === 'race') this.setPaused(!this.paused);
    };
    this.input.onAccelPress = () => {
      const r = this.race;
      if (this.mode !== 'race' || this.paused || !r) return;
      const t = r.phase === 'countdown' ? -r.countdown : r.raceTime;
      if (t <= START_BOOST.latest) this.startTimer.press(t);
    };
    this.input.onRestart = () => {
      if (this.mode === 'race') this.startRace();
    };

    const on = (sel: string, fn: () => void) =>
      document.querySelectorAll<HTMLElement>(sel).forEach((el) =>
        el.addEventListener('click', () => {
          this.sound.unlock();
          this.sound.click();
          fn();
        }),
      );

    on('[data-action="race"]', () => this.startRace());
    on('[data-action="how"]', () => ui.overlay('how', true));
    on('#how [data-action="close"]', () => ui.overlay('how', false));
    on('[data-action="leaderboard"]', () => void this.openLeaderboard());
    on('#leaderboard [data-action="close"]', () => ui.overlay('leaderboard', false));
    on('[data-action="resume"]', () => this.setPaused(false));
    on('[data-action="restart"]', () => this.startRace());
    on('[data-action="quit"]', () => this.toTitle());
    on('[data-action="again"]', () => this.startRace());
    on('[data-action="menu"]', () => this.toTitle());
    $('#pause-btn').addEventListener('click', () => this.setPaused(true));

    const qualityLabel = () => `Quality: ${this.settings.quality}`;
    ui.setToggle('muted', !this.settings.muted);
    ui.setToggle('ghost', this.settings.ghost);
    ui.setToggle('quality', true, qualityLabel());
    this.sound.muted = this.settings.muted;
    on('[data-toggle="muted"]', () => {
      this.settings.muted = !this.settings.muted;
      this.sound.muted = this.settings.muted;
      ui.setToggle('muted', !this.settings.muted);
      saveSettings(this.settings);
    });
    on('[data-toggle="ghost"]', () => {
      this.settings.ghost = !this.settings.ghost;
      ui.setToggle('ghost', this.settings.ghost);
      saveSettings(this.settings);
    });
    on('[data-toggle="quality"]', () => {
      const order: Settings['quality'][] = ['auto', 'high', 'low'];
      this.settings.quality = order[(order.indexOf(this.settings.quality) + 1) % order.length]!;
      ui.setToggle('quality', true, qualityLabel());
      saveSettings(this.settings);
      this.applyQuality();
    });

    ui.buildKartPicker(this.settings.kartColor, (i) => {
      this.sound.unlock();
      this.sound.click();
      this.settings.kartColor = i;
      saveSettings(this.settings);
      this.scene.remove(this.kartModel.root);
      this.kartModel.dispose();
      this.kartModel = new KartModel(KART_COLORS[i]!);
      this.scene.add(this.kartModel.root);
    });

    $('#submit-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submitScore();
    });

    const link = document.querySelector<HTMLAnchorElement>('#source-link');
    if (link) link.href = 'https://github.com/Bilalm354/kart-racer-3';

    ui.setTitlePb(this.pb.totalMs);
  }

  // ---------------------------------------------------------------- flow

  showTitle() {
    this.toTitle();
  }

  private toTitle() {
    this.mode = 'title';
    this.paused = false;
    this.race = null;
    this.ui.show('title');
    this.ui.setRacing(false, this.touch);
    this.ui.showHint(false);
    this.ui.startHint(null);
    this.ui.warn(null);
    this.ui.boostVignette(false);
    this.ui.setTitlePb(this.pb.totalMs);
    this.ghostModel.setVisible(false);
    this.chase.orbit = 0.35;
    this.input.clear();
  }

  private startRace() {
    this.sound.unlock();
    this.mode = 'race';
    this.paused = false;
    this.placeOnGrid();
    this.race = new Race({
      laps: this.def.laps,
      trackLength: this.path.length,
      startS: this.startS,
      checkpointCount: CHECKPOINTS,
      countdownSeconds: 3,
    });
    this.recorder.reset();
    this.startTimer.reset();
    this.ui.startHint(this.touch ? 'Tap the screen on GO! for a boost' : 'Press W just as GO! appears for a boost');
    this.wrongWay = 0;
    this.chase.orbit = 0;
    this.chase.snap();
    this.input.clear();
    this.ui.show('none');
    this.ui.setRacing(true, this.touch);
    this.ui.boostVignette(false);
    this.ui.warn(null);
    this.hintTimer = this.touch ? 0 : 7;
    this.ui.showHint(this.hintTimer > 0);
  }

  private setPaused(p: boolean) {
    if (this.mode !== 'race') return;
    this.paused = p;
    this.ui.overlay('pause', p);
    this.input.clear();
    this.lastFrame = performance.now();
  }

  private async openLeaderboard() {
    this.ui.overlay('leaderboard', true);
    $('#lb-source').textContent = '';
    $('#lb-list').innerHTML = '<li class="empty">Loading…</li>';
    const entries = await this.leaderboard.top(this.def.id, 10);
    $('#lb-source').textContent = `(${this.leaderboard.label})`;
    this.ui.renderLeaderboard('#lb-list', entries);
  }

  private async submitScore() {
    if (!this.lastResult) return;
    const input = $<HTMLInputElement>('#name-input');
    const name = cleanName(input.value);
    if (!name) {
      this.ui.setSubmitStatus('Type a name first');
      input.focus();
      return;
    }
    this.settings.name = name;
    saveSettings(this.settings);
    this.ui.setSubmitStatus('Saving…');
    const entry = {
      name,
      totalMs: this.lastResult.totalMs,
      bestLapMs: Math.min(...this.lastResult.lapTimes),
    };
    try {
      await this.leaderboard.submit(this.def.id, entry);
      this.ui.setSubmitStatus(
        this.leaderboard.kind === 'supabase' ? 'Saved to the global leaderboard' : 'Saved on this device',
        true,
      );
    } catch {
      this.ui.setSubmitStatus('Could not save that time');
    }
    const top = await this.leaderboard.top(this.def.id, 8);
    this.ui.renderLeaderboard('#results-lb', top, entry);
  }

  // ---------------------------------------------------------------- loop

  start() {
    this.lastFrame = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.frame(dt);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private frame(dt: number) {
    if (!this.paused) {
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= STEP && steps < MAX_STEPS) {
        this.snapshot();
        this.tick(STEP);
        this.accumulator -= STEP;
        steps++;
      }
      if (steps === MAX_STEPS) this.accumulator = 0;
    }
    this.render(this.paused ? 0 : dt);
    this.watchPerformance(dt);
  }

  private chooseInput(): KartInput {
    if (this.mode !== 'race' || !this.race) return autopilot(this.kart, this.path, this.proj.s);
    if (this.race.phase === 'countdown') return NO_INPUT;
    if (this.race.phase === 'finished') return autopilot(this.kart, this.path, this.proj.s);
    if (BOT) return autopilot(this.kart, this.path, this.proj.s);
    return this.input.read();
  }

  private tick(dt: number) {
    const k = this.kart;
    const input = this.chooseInput();
    this.lastInput = input;
    const surface = Math.abs(this.proj.lateral) <= this.def.width / 2 + 0.6 ? 'road' : 'grass';
    const kartEvents = stepKart(k, input, { surface, onBoostPad: onBoostPad(this.track.pads, k.x, k.z) }, dt);

    const desired = { x: k.vx * dt, y: k.vy * dt, z: k.vz * dt };
    const res = this.physics.move(desired);
    const impact = applyResolvedMovement(k, desired, res.moved, res.grounded, dt, res.wallNormal);
    if (impact > 6 && this.mode === 'race') {
      this.sound.bump(impact);
      this.chase.addShake(Math.min(1, impact / 25));
    }

    const prevS = this.proj.s;
    this.proj = this.path.project(k.x, k.z, this.proj.index);

    if (this.race && this.mode === 'race') {
      const events = this.race.update(dt, prevS, this.proj.s);
      for (const e of events) this.onRaceEvent(e);
      const sinceGo = this.race.phase === 'countdown' ? -this.race.countdown : this.race.raceTime;
      const start = this.startTimer.result(sinceGo);
      if (start) this.onStart(start);
      if (this.race.phase === 'racing') {
        this.recorder.record(this.race.currentLapTime, {
          x: k.x, y: k.y, z: k.z, yaw: k.yaw, drift: k.driftDir,
        });
        this.checkWrongWay(dt);
      }
    }
    for (const e of kartEvents) this.onKartEvent(e);
    this.time += dt;
  }

  private onStart(r: StartResult) {
    this.ui.startHint(null);
    if (r.grade === 'early') {
      this.kart.stallTime = r.stall;
      this.sound.stall();
      this.ui.toast('Too early! Engine stalled', 1300);
    } else if (r.boost > 0) {
      addBoost(this.kart, r.boost);
      this.sound.boost();
      this.ui.toast(r.grade === 'perfect' ? 'PERFECT START!' : 'Good start!', 1300);
    }
  }

  private checkWrongWay(dt: number) {
    const f = this.path.frameAt(this.proj.s);
    const dot = Math.sin(this.kart.yaw) * f.tx + Math.cos(this.kart.yaw) * f.tz;
    const speed = forwardSpeed(this.kart);
    const wrong = (dot < -0.3 && speed > 2) || (dot > 0.3 && speed < -2);
    this.wrongWay = wrong ? this.wrongWay + dt : 0;
    this.ui.warn(this.wrongWay > 0.8 ? 'WRONG WAY!' : null);
  }

  private onKartEvent(e: KartEvent) {
    if (this.mode !== 'race') return;
    switch (e.type) {
      case 'hop':
        this.sound.hop();
        break;
      case 'drift-level':
        if (e.level > 0) this.sound.driftLevel(e.level);
        break;
      case 'boost':
        this.sound.boost();
        if (e.source === 'drift' && this.kart.boostTime > 1.2) this.ui.toast('Ultra boost!', 900);
        break;
      default:
    }
  }

  private onRaceEvent(e: RaceEvent) {
    const race = this.race!;
    switch (e.type) {
      case 'countdown':
        this.ui.callout(String(e.value), 'big', 900);
        this.sound.countdown(false);
        break;
      case 'go':
        this.ui.callout('GO!', 'big', 800);
        this.sound.countdown(true);
        break;
      case 'lap': {
        this.sound.lap(e.best);
        const isPbLap = this.pb.bestLapMs === null || e.lapMs < this.pb.bestLapMs;
        if (isPbLap) {
          this.pb.bestLapMs = e.lapMs;
          savePersonalBest(this.def.id, this.pb);
        }
        if (!this.ghostLap || e.lapMs < this.ghostLap.lapMs) {
          this.ghostLap = this.recorder.finish(e.lapMs);
          save(`ghost:${this.def.id}`, this.ghostLap);
        }
        this.recorder.reset();
        if (race.phase !== 'finished') {
          const next = race.lap;
          this.ui.callout(next === race.config.laps ? 'FINAL LAP' : `LAP ${next}`, 'small', 1100);
          if (isPbLap) this.ui.toast('New best lap!');
        }
        break;
      }
      case 'finish': {
        this.sound.finish();
        this.ui.callout('FINISH!', 'big', 1400);
        this.mode = 'finished';
        this.lastResult = { totalMs: e.totalMs, lapTimes: e.lapTimes };
        const newPb = this.pb.totalMs === null || e.totalMs < this.pb.totalMs;
        if (newPb) {
          this.pb.totalMs = e.totalMs;
          savePersonalBest(this.def.id, this.pb);
        }
        this.ui.warn(null);
        this.chase.orbit = 0.25;
        window.clearTimeout(this.finishTimer);
        this.finishTimer = window.setTimeout(() => {
          if (this.mode !== 'finished') return;
          this.ui.setRacing(false, this.touch);
          this.ui.boostVignette(false);
          this.ui.showResults(e.totalMs, e.lapTimes, newPb, this.settings.name);
          void this.leaderboard.top(this.def.id, 8).then((top) => this.ui.renderLeaderboard('#results-lb', top));
        }, 1700);
        break;
      }
      default:
    }
  }

  // ---------------------------------------------------------------- render

  private render(dt: number) {
    const alpha = this.paused ? 1 : this.accumulator / STEP;
    const k = this.kart;
    const v = this.view;
    Object.assign(v, k);
    v.x = this.prev.x + (k.x - this.prev.x) * alpha;
    v.y = this.prev.y + (k.y - this.prev.y) * alpha;
    v.z = this.prev.z + (k.z - this.prev.z) * alpha;
    let dy = k.yaw - this.prev.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    v.yaw = this.prev.yaw + dy * alpha;

    this.kartModel.update(v, dt, this.time);
    this.updateGhost(dt);
    this.chase.update(v, dt, this.time);
    this.track.update(this.time);
    this.scenery.update(this.time);
    if (dt > 0) this.emitEffects(v, dt);
    this.sparks.update(dt, 9);
    this.smoke.update(dt, -1.5);

    // Sun and its shadow box follow the kart
    this.sun.position.set(v.x + 40, 70, v.z + 25);
    this.sun.target.position.set(v.x, 0, v.z);

    const racing = this.mode === 'race' && this.race !== null;
    const speedRatio = forwardSpeed(k) / TUNING.maxSpeed;
    this.sound.updateEngine(
      Math.abs(speedRatio),
      this.lastInput.throttle,
      k.driftDir !== 0 ? k.driftLevel : -1,
      (racing || this.mode === 'finished') && !this.paused,
    );

    if (racing && this.race) {
      const r = this.race;
      this.ui.updateHud({
        lap: r.lap,
        laps: r.config.laps,
        raceMs: r.raceTime * 1000,
        lapMs: r.currentLapTime * 1000,
        speedKmh: (forwardSpeed(k) >= 0 ? horizontalSpeed(k) : 0) * 3.6,
        bestLapMs: this.pb.bestLapMs,
        driftLevel: k.driftDir !== 0 ? k.driftLevel : 0,
        progress: r.phase === 'countdown' ? 0 : r.progress(this.proj.s),
      });
      this.ui.boostVignette(k.boostPower > 0.3);
      if (this.hintTimer > 0 && r.phase === 'racing' && dt > 0) {
        this.hintTimer -= dt;
        if (this.hintTimer <= 0) this.ui.showHint(false);
      }
    }

    this.renderer.render(this.scene, this.chase.camera);
  }

  private updateGhost(dt: number) {
    const race = this.race;
    const g = this.ghostLap;
    const show = !!g && !!race && this.settings.ghost && this.mode === 'race'
      && race.phase === 'racing' && race.currentLapTime < g.lapMs / 1000 + 0.5;
    this.ghostModel.setVisible(show);
    if (!show || !g || !race) return;
    const px = this.ghostPose.x;
    const pz = this.ghostPose.z;
    ghostPoseAt(g, race.currentLapTime, this.ghostPose);
    const gv = this.ghostView;
    gv.x = this.ghostPose.x;
    gv.y = this.ghostPose.y;
    gv.z = this.ghostPose.z;
    gv.yaw = this.ghostPose.yaw;
    gv.driftDir = this.ghostPose.drift as -1 | 0 | 1;
    if (dt > 0) {
      gv.vx = (gv.x - px) / dt;
      gv.vz = (gv.z - pz) / dt;
    }
    this.ghostModel.update(gv, dt, this.time);
  }

  private emitEffects(v: KartState, dt: number) {
    const angle = v.yaw - this.kartModel.driftAngle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const toWorld = (lx: number, ly: number, lz: number) => ({
      x: v.x + lx * cos + lz * sin,
      y: v.y + ly,
      z: v.z - lx * sin + lz * cos,
    });
    const speed = Math.hypot(v.vx, v.vz);
    const back = { x: -Math.sin(v.yaw), z: -Math.cos(v.yaw) };
    const r = Math.random;

    // Drift sparks + tyre marks
    const drifting = v.driftDir !== 0 && v.grounded;
    this.kartModel.rearWheels.forEach((w, i) => {
      const p = toWorld(w.x, 0.1, w.z);
      this.skids.add(i as 0 | 1, drifting ? p : null);
      if (!drifting) return;
      const count = Math.round((v.driftLevel > 0 ? 70 : 35) * dt + r() * 0.6);
      for (let n = 0; n < count; n++) {
        const outward = -v.driftDir * (w.x > 0 ? 1 : -1);
        const vx = back.x * (2 + r() * 3) + (r() - 0.5) * 3 + outward * 0;
        const vz = back.z * (2 + r() * 3) + (r() - 0.5) * 3;
        if (v.driftLevel > 0) {
          this.sparks.emit(p.x, p.y + 0.1, p.z, vx, 2 + r() * 3, vz, DRIFT_COLORS[v.driftLevel], 0.22 + r() * 0.12, 0.25 + r() * 0.2);
        } else {
          this.smoke.emit(p.x, p.y + 0.2, p.z, vx * 0.4, 0.6 + r(), vz * 0.4, DRIFT_COLORS[0], 0.7 + r() * 0.5, 0.5 + r() * 0.3);
        }
      }
    });

    // Boost exhaust
    // Stalled engine: puffs of dark smoke
    if (v.stallTime > 0) {
      for (const e of this.kartModel.exhausts) {
        if (r() > dt * 14) continue;
        const p = toWorld(e.x, e.y, e.z - 0.3);
        this.smoke.emit(p.x, p.y, p.z, back.x * 1.5 + (r() - 0.5), 1 + r(), back.z * 1.5 + (r() - 0.5), STALL_SMOKE, 0.6 + r() * 0.4, 0.7);
      }
    }

    // Boost exhaust
    if (v.boostPower > 0.1) {
      const hot = v.boostTime > 0.8;
      for (const e of this.kartModel.exhausts) {
        const p = toWorld(e.x, e.y, e.z - 0.6);
        for (let n = 0; n < 2; n++) {
          this.sparks.emit(
            p.x, p.y, p.z,
            back.x * 6 + (r() - 0.5), (r() - 0.2) * 1.5, back.z * 6 + (r() - 0.5),
            hot ? DRIFT_COLORS[1] : DRIFT_COLORS[2], 0.35 + r() * 0.2, 0.18 + r() * 0.1,
          );
        }
      }
    }

    // Grass dust
    if (Math.abs(this.proj.lateral) > this.def.width / 2 + 0.6 && speed > 4) {
      for (const w of this.kartModel.rearWheels) {
        if (r() > speed * dt * 1.2) continue;
        const p = toWorld(w.x, 0.15, w.z);
        this.smoke.emit(p.x, p.y, p.z, back.x * 2 + (r() - 0.5), 0.8 + r(), back.z * 2 + (r() - 0.5), GRASS_DUST, 0.9 + r() * 0.5, 0.6);
      }
    }
  }

  private watchPerformance(dt: number) {
    if (this.settings.quality !== 'auto' || dt <= 0) return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 120) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes = [];
    if (avg > 1 / 40) {
      if (this.pixelRatio > 0.8) {
        this.pixelRatio = Math.max(0.75, this.pixelRatio - 0.25);
        this.renderer.setPixelRatio(this.pixelRatio);
        this.resize();
      } else if (this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.enabled = false;
      }
    }
  }
}

const GRASS_DUST = new Color(0xb9a77a);
const STALL_SMOKE = new Color(0x55585f);
