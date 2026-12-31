import {
  Color, DirectionalLight, Fog, HemisphereLight, PCFSoftShadowMap, Scene, WebGLRenderer,
} from 'three';
import { Sound } from './audio/sound';
import { Input, isTouchDevice } from './core/input';
import { ChaseCamera } from './render/chaseCamera';
import { ItemBoxView } from './render/itemBoxes';
import { ParticleSystem, SkidMarks } from './render/effects';
import { RaceEffects } from './render/raceEffects';
import { CrowdKarts } from './render/crowdKarts';
import { KART_COLORS, KartModel, lookFrom, type KartLook, type KartView } from './render/kartModel';
import { buildScenery, type Scenery } from './render/scenery';
import { GhostRecorder, ghostSplits, type GhostLap } from './sim/ghost';
import {
  createKartState, forwardSpeed, horizontalSpeed, TUNING, type KartEvent, type KartState,
} from './sim/kartPhysics';
import type { RaceEvent } from './sim/race';
import { RaceSim, type Racer, type RacerSpec, type SimEvent } from './sim/raceSim';
import { cpuRace, rivalSpecs } from './sim/rivals';
import { RaceFinish } from './sim/raceFinish';
import { GrandPrix } from './sim/grandPrix';
import { cupById, cupTrack } from './track/cups';
import { awardTrophy, loadTrophies, nextCup, trophyFor } from './ui/trophies';
import type { StartResult } from './sim/startBoost';
import { TrialSeries } from './sim/trialSeries';
import { GhostRunner } from './render/ghostRunner';
import { quantizeInput, RACE_COUNTDOWN_S, ReplayRecorder } from './sim/replay';
import { trackEvent, type GameEvent, type RaceKind } from './services/analytics';
import {
  load, loadPersonalBest, loadSettings, save, savePersonalBest, saveSettings,
  type PersonalBest, type Settings,
} from './services/storage';
import { buildTrack, type BuiltTrack } from './track/buildTrack';
import { TrackPath } from './track/trackPath';
import type { TrackDef } from './track/tracks';
import type { WallSegment } from './track/walls';
import { $, UI, hex } from './ui/ui';
import { TrackMap } from './ui/trackMap';
import { RACE_CHECKPOINTS as CHECKPOINTS } from './sim/raceSim';
import { ITEM_RULES, type ItemBox } from './sim/items';
import { CHALLENGE_LAPS, normalizeCode } from './shared/challengeRules';
import type { ChallengeFlow } from './ui/challengeFlow';
import type { SetupFlow } from './ui/setupFlow';
import type { Garage } from './ui/garage';
import { bindMenus, type MenuMode } from './ui/menuBindings';
import { LiveRaceGlue } from './liveRace';
import { DriftTip, driftTipText } from './ui/driftTip';
import { StuckTip, stuckTip } from './ui/stuckTip';
import { DailyFlow } from './ui/dailyFlow';
import { dailyMedalFor, dailyMedalNextText, dailyMedals } from './ui/dailyMedals';
import { namesOf } from './ui/dailyRivals';
import { RivalAlert } from './ui/rivalAlert';
import { rulesWith } from './shared/dailyRules';
import { dailyDate, dailyId, dailyLabel, dailyTrack, isOpenDaily } from './track/daily';
import { BoardFlow, type FinishedRun } from './ui/boardFlow';
import type { CreatorFlow } from './ui/creatorFlow';
import { takeCreatorParam } from './services/creator';
import type { LiveFlow, LiveRaceStart } from './ui/liveFlow';
import { LIVE_LAPS, LIVE_PLAYERS } from './shared/liveProtocol';
import { RampageGlue, rampageBestKey } from './rampage/rampageGlue';
import { TakedownPop } from './rampage/takedownPop';
import { clockText, RAMPAGE_TIP, type Medal } from './rampage/rampageView';
import { RAMPAGE, rampageRivals } from './sim/rampage';
import { huntInput } from './sim/rampageHunter';
import { RAMPAGE_LAPS } from './sim/replay';
import { SCRAPYARD } from './track/scrapyard';
import { RAMPAGE_RUN_MS } from './shared/scoreRules';
import { RAMPAGE_RULES } from './shared/trackRules';
import { ClimbGlue } from './climbGlue';
import { SCHOOL } from './track/school';
import { DRILLS } from './school/drills';
import { loadSchoolBests, SchoolGlue } from './school/schoolGlue';
import { schoolHud, schoolStatus, showSchoolResult, showStarCount } from './ui/schoolView';

const STEP = 1 / 60;
const MAX_STEPS = 5;
/** background re-run steps per frame after a CPU race (~0.1 s of work in all, spread so phones keep 60 fps; done before the results show) */
const RACE_FINISH_STEPS = 60;

type Screen = 'title' | 'race' | 'finished';
/**
 * challenge: a 3-lap time trial against the leader's ghost (ui/challengeFlow.ts);
 * creator: the same against the game's creator's best run (ui/creatorFlow.ts)
 * practice: free laps while waiting in a live room, friends on the same map shown (no timing kept)
 */
export type GameMode = MenuMode;
/** solo runs against someone else's time */
const VERSUS: readonly GameMode[] = ['challenge', 'creator'];

const params = new URLSearchParams(location.search);
/** ?bot lets the autopilot race for the player (used by automated browser tests) */
const BOT = params.has('bot');
/** ?bot=0 drives without using boost boxes (a slower lap, for e2e) */
const BOT_ITEM_SKILL = params.get('bot') ? Number(params.get('bot')) : 1;

/** no input: a live race keeps going while the pause menu is open */
const IDLE_INPUT = { throttle: 0, brake: 0, steer: 0, drift: false, item: false };

/** The player's slot on the title screen, where everyone is driven by AI. */
const ATTRACT_DRIVER = { speed: 1, pace: 0.99, rocketStart: 0, wander: 0.5, drift: true };

interface World {
  def: TrackDef;
  path: TrackPath;
  track: BuiltTrack;
  scenery: Scenery;
  walls: WallSegment[];
  /** fingerprint of the track's rules: PBs, ghosts and scores are filed under it */
  ruleset: string;
}

/**
 * Owns the scene and the flow between screens. The race itself (every
 * kart, laps, positions) lives in the pure RaceSim; this class feeds it
 * input, turns its events into sound and UI, and draws it.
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
  private readonly hemi: HemisphereLight;
  private world!: World;
  private sim!: RaceSim;
  private models: KartView[] = [];
  /** a Rampage's CPU karts, drawn together (null in any other mode) */
  private crowd: CrowdKarts | null = null;
  private boxView: ItemBoxView | null = null;
  private views: KartState[] = [];
  /** your PB run (Time Trial), the challenge leader or the creator */
  private readonly ownGhost = new GhostRunner({ body: 0xffffff, accent: 0xbfe6ff });
  /** Time Trial: a leaderboard time's ghost, with its name over it */
  private readonly boardGhost = new GhostRunner({ body: 0xffd23f, accent: 0xfff1b0 }, $('#ghost-tag'));
  private readonly sparks = new ParticleSystem(700, true);
  private readonly smoke = new ParticleSystem(400, false);
  private readonly skids = new SkidMarks(1200);
  private readonly effects = new RaceEffects(this.sparks, this.smoke, this.skids, {
    cameraPosition: () => this.chase.camera.position,
    trackDef: () => this.world.def,
    boxes: () => this.sim.boxes,
  });
  private readonly input = new Input();
  private readonly sound = new Sound();
  private readonly ui = new UI();
  /** leaderboards, posting, the Time Trial ghost pick and the board name */
  private readonly board: BoardFlow;
  private readonly touch = isTouchDevice();
  private challenge!: ChallengeFlow;

  /** Opens the Challenges dialog. No button does any more (Time Trial results and ?c= links do); e2e uses this. */
  openChallenges(): void {
    this.challenge.open();
  }
  private creator!: CreatorFlow;
  private live!: LiveFlow;
  private setup!: SetupFlow;
  private rivalAlert!: RivalAlert;
  private garage!: Garage;
  /** live races and practice: rivals' poses, results, name tags, spectating */
  private readonly liveGlue: LiveRaceGlue;
  /** a Rampage run's look: flying wrecks, callouts, its HUD and local best */
  private readonly rampage: RampageGlue;
  /** Rampage's clock for the HUD ("0:47"), set each frame by the glue */
  private rampageClock: string | undefined;

  /** the driving school: the drill on now, its coach, example ghost and demo */
  private readonly school: SchoolGlue;
  /** a Climb run: the race on now, the ladder between races, your best */
  private readonly climb: ClimbGlue;

  private screen: Screen = 'title';
  private gameMode: GameMode = 'race';
  private paused = false;
  private settings: Settings;
  private pb!: PersonalBest;
  private ghostLap: GhostLap | null = null;
  private readonly recorder = new GhostRecorder();

  private accumulator = 0;
  private livePauseMenu = false;
  private lastFrame = 0;
  private time = 0;
  private wrongWay = 0;
  private itemHintShown = false;
  /** seconds the player has held a stored boost without firing one (for the TAP! bubble) */
  private boostIdle = 0;
  /** combo tips already shown this race (2 = "tap twice", 3 = "tap 3 times") */
  private comboTips = new Set<number>();
  private stripTimer = 0;
  private readonly trackMap = new TrackMap($('#track-map'));
  private mapOn = false;
  private finishTimer = 0;
  private celebrate = 0;
  private resultsShown = false;
  /** a Grand Prix in progress: every track in order, points per race */
  private gp: GrandPrix | null = null;
  /** the finished cup's trophy is kept (once) */
  private cupDone = false;
  /** a track raced only in cups is on now; null for a main track or a daily */
  private cupTrack: TrackDef | null = null;
  /** a Time Trial over every track in a row, one total */
  private series: TrialSeries | null = null;
  /** karts on the grid of the current live race (its replay is checked from there) */
  private liveGridSize = 2;
  /** the live race running (or just finished) is at Easy speed */
  private liveEasy = false;
  /** the daily track on now (its date), null for a fixed track */
  private daily: string | null = null;
  private readonly dailyFlow: DailyFlow;
  /** the first-race "Hold DRIFT + steer" tip */
  private readonly driftTip = new DriftTip();
  private readonly stuckTip = new StuckTip();
  /** the player's kart blinks until then (this.time) after being put back on the road */
  private blinkUntil = 0;
  private lastResult: FinishedRun | null = null;
  /** a race vs the CPU you've finished: the rest of it re-run in the background, so their times show at once */
  private raceFinish: RaceFinish | null = null;
  /** input replay of the current time trial, sent with the score */
  private replay: ReplayRecorder | null = null;
  private frameTimes: number[] = [];
  private pixelRatio = 1;

  constructor(canvas: HTMLCanvasElement, private readonly tracks: TrackDef[]) {
    this.settings = loadSettings();
    this.board = new BoardFlow(this.ui, {
      tracks: this.tracks,
      bot: BOT,
      settings: () => this.settings,
      trackId: () => this.world.def.id,
      trackLength: () => this.world.path.length,
      ruleset: () => this.world.ruleset,
      pb: () => this.pb,
      screen: () => this.screen,
      gameMode: () => this.gameMode,
      gridSlot: () => this.player.spec.gridSlot ?? 0,
      gridSize: () => this.liveGridSize,
      liveEasy: () => this.liveEasy,
      setupMode: () => this.setup.mode,
      setupKind: () => this.setup.kind,
      lastResult: () => this.lastResult,
      series: () => this.series,
      toTitle: () => this.toTitle(),
      click: () => this.sound.click(),
      ghostsOn: () => {
        this.settings.ghost = true;
        this.ui.setToggle('ghost', true);
        saveSettings(this.settings);
      },
      challengeFromTrial: (...args) => this.challenge.fromTimeTrial(...args),
    });
    this.liveGlue = new LiveRaceGlue(this.ui, {
      step: STEP,
      live: () => this.live,
      sim: () => this.sim,
      player: () => this.player,
      chase: () => this.chase,
      models: () => this.models,
      views: () => this.views,
      screen: () => this.screen,
      gameMode: () => this.gameMode,
      resultsShown: () => this.resultsShown,
      playerName: () => this.settings.name || 'You',
      remodel: (r, color, look) => this.remodel(r, color, look),
      mapGone: (r, gone) => this.trackMap.setGone(r.index, gone),
    });
    this.rampage = new RampageGlue({
      sim: () => this.sim,
      player: () => this.player,
      models: () => this.models,
      reducedMotion: () => this.reducedMotion,
      callout: (text) => this.ui.takedownCallout(text),
      crunch: (chain) => this.sound.crunch(chain),
      shake: (n) => this.chase.addShake(n),
      spark: (...a) => this.sparks.emit(...a),
      smoke: (...a) => this.smoke.emit(...a),
      mapWrecked: (i, on) => this.trackMap.setWrecked(i, on),
      hud: (h) => {
        this.ui.setRampage(h);
        this.rampageClock = h.clock;
      },
      announce: (text) => this.ui.callout(text, 'big', 1100),
      bonus: (text) => this.ui.timeBonus(text),
      tick: (overtime) => this.sound.tick(overtime),
      hurry: (on) => this.sound.hurry(on),
      passed: (name) => this.ui.toast(name ? `You passed ${name}!` : 'New personal best!', 1300),
    }, () => rampageBestKey(this.world.def.id), new TakedownPop({
      scene: this.scene,
      camera: () => this.chase.camera,
      reducedMotion: () => this.reducedMotion,
      layer: document.querySelector<HTMLElement>('#app') ?? document.body,
      score: () => document.querySelector<HTMLElement>('#hud-score'),
    }));

    this.school = new SchoolGlue({
      scene: () => this.scene,
      path: () => this.world.path,
      walls: () => this.world.walls,
      sim: () => this.sim,
      touch: () => this.input.touchActive,
      recordedRun: () => this.recorder.finish(Math.round(this.player.race.raceTime * 1000)),
      standAgain: () => {
        this.newSim([this.sim.player!.spec], this.school.simOptions());
        this.ui.startCue(true);
      },
      toast: (text, ms) => this.ui.toast(text, ms),
      showInput: (h) => {
        this.input.showHands(h);
        this.ui.showKeys(h);
      },
    });

    this.climb = new ClimbGlue({ ui: this.ui, sim: () => this.sim });

    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.applyQuality();

    this.hemi = new HemisphereLight(0xdff3ff, 0x5c8a3a, 1.9);
    this.sun = new DirectionalLight(0xfff1d6, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.touch ? 1024 : 2048, this.touch ? 1024 : 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 300;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.scene.add(this.skids.mesh, this.sparks.points, this.smoke.points);

    this.scene.add(this.ownGhost.root, this.boardGhost.root);

    this.dailyFlow = new DailyFlow({
      selectTrack: (id) => this.selectTrack(id),
      showBoard: () => {
        this.setup.renderHeading();
        void this.board.showBoard();
      },
      toast: (text, ms) => this.ui.toast(text, ms),
      rank: async (trackId, totalMs) => {
        const top = await this.board.leaderboard.top(trackId, this.world.ruleset, 50);
        return top.length ? top.filter((e) => e.totalMs < totalMs).length + 1 : null;
      },
      passed: () => namesOf(this.board.passedRows),
    });
    this.loadTrack(this.currentTrackDef());
    const flows = bindMenus(this.ui, {
      daily: this.dailyFlow,
      trackName: (id) => (dailyDate(id) ? dailyTrack(dailyDate(id)!).def.name : this.tracks.find((t) => t.id === id)?.name ?? id),
      shareDaily: () => {
        const r = this.lastResult;
        if (r) void this.dailyFlow.share(this.world.def.id, r.totalMs);
      },
      tracks: this.tracks,
      touch: this.touch,
      sound: this.sound,
      input: this.input,
      board: this.board,
      liveGlue: this.liveGlue,
      settings: () => this.settings,
      screen: () => this.screen,
      gameMode: () => this.gameMode,
      paused: () => this.paused,
      gp: () => this.gp,
      series: () => this.series,
      trackId: () => this.world.def.id,
      reducedMotion: () => this.reducedMotion,
      kartLook: () => this.kartLook(),
      selectTrack: (id) => this.selectTrack(id),
      startRace: (mode, liveStart) => this.startRace(mode, liveStart),
      startGrandPrix: () => this.startGrandPrix(),
      cupAfter: () => {
        const gp = this.gp;
        if (!gp || this.cupPlace() !== 1) return null;
        this.keepTrophy();
        return nextCup(loadTrophies(), gp.cup, this.settings.difficulty) ?? gp.cup;
      },
      startSeries: () => this.startSeries(),
      restart: () => this.restart(),
      toTitle: (keepRoom) => this.toTitle(keepRoom),
      setPaused: (p) => this.setPaused(p),
      startPractice: (map) => this.startPractice(map),
      school: this.school,
      startSchool: (id, demo) => this.startSchool(id, demo),
      pressStart: () => {
        if (!(this.gameMode === 'school' && this.school.startTaken) && this.screen === 'race' && !this.paused && this.sim.player) {
          this.replay?.pressStart();
          this.sim.pressStart(this.sim.player);
        }
      },
      setupAttract: () => this.setupAttract(),
      applyQuality: () => this.applyQuality(),
      applyMotion: () => this.applyMotion(),
      applyTrackMap: () => this.applyTrackMap(),
    });
    this.garage = flows.garage;
    this.setup = flows.setup;
    this.rivalAlert = new RivalAlert({
      top: (id, ruleset, limit) => this.board.leaderboard.top(id, ruleset, limit),
      openDaily: (date) => this.setup.openDaily(date),
      toast: (text, ms) => this.ui.toast(text, ms),
      onTitle: () => this.screen === 'title',
    });
    this.live = flows.live;
    this.creator = flows.creator;
    this.challenge = flows.challenge;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'race' && !this.paused) this.setPaused(true);
    });

    if (params.has('test')) (window as unknown as { __game: Game }).__game = this;
  }

  // ------------------------------------------------- handles for tests/debug

  /** the challenge / creator / own-best ghost (e2e checks it) */
  get ghostModel(): KartModel {
    return this.ownGhost.model;
  }

  get player(): Racer {
    return this.sim.player ?? this.sim.racers[0]!;
  }

  get kart(): KartState {
    return this.player.kart;
  }

  get race() {
    return this.screen === 'title' ? null : this.player.race;
  }

  get proj() {
    return this.player.proj;
  }

  get racers() {
    return this.sim.racers;
  }

  // ---------------------------------------------------------------- setup

  private currentTrackDef(): TrackDef {
    if (this.daily) return dailyTrack(this.daily).def;
    if (this.cupTrack) return this.cupTrack;
    return this.tracks.find((t) => t.id === this.settings.trackId) ?? this.tracks[0]!;
  }

  /** Build (or rebuild) the world for a track. */
  private loadTrack(def: TrackDef) {
    if (this.world) {
      this.scene.remove(this.world.track.group, this.world.scenery.group);
      this.world.track.dispose();
      this.world.scenery.dispose();
    }
    const path = new TrackPath(def);
    const track = buildTrack(path);
    const scenery = buildScenery(path, this.touch || this.settings.quality === 'low');
    // 'dev' only if the generated rules are missing this track (a test catches that); a daily's is worked out here
    const ruleset = (def.id === SCRAPYARD.id ? RAMPAGE_RULES[def.id] : rulesWith(def.id)[def.id])?.ruleset ?? 'dev';
    this.world = { def, path, track, scenery, walls: track.walls, ruleset };
    this.sound.setTheme(def.theme ?? 'meadow');
    this.scene.add(scenery.group, track.group);
    this.scene.fog = new Fog(def.palette.horizon, 180, 720);
    this.scene.background = new Color(def.palette.horizon);
    this.hemi.color.setHex(def.palette.skyLight ?? 0xdff3ff);
    this.hemi.groundColor.setHex(def.palette.groundLight ?? 0x5c8a3a);
    this.hemi.intensity = def.palette.ambient ?? 1.9;
    this.sun.color.setHex(def.palette.sun ?? 0xfff1d6);
    this.sun.intensity = def.palette.sunIntensity ?? 2.6;

    this.pb = loadPersonalBest(def.id, ruleset);
    // your PB run's ghost (ghost: once held a best lap)
    this.ghostLap = load<GhostLap | null>(`ghostrun:${def.id}:${ruleset}`, null);
    this.ui.setTitlePb(this.pb.totalMs, this.titlePbMedal());
    this.setupAttract();
  }

  private titlePbMedal(): Medal | null {
    return this.daily && this.pb.totalMs !== null ? dailyMedalFor(this.pb.totalMs, this.world.path.length).medal : null;
  }

  /** The player's choice, or the system's "reduce motion" setting until they make one. */
  private get reducedMotion(): boolean {
    return this.settings.reduceMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** Reduced motion: no camera shake, a calmer field of view, no boost vignette or bouncy UI. */
  /** The track map shows in every race (not practice) unless turned off in Settings. */
  private applyTrackMap() {
    this.trackMap.visible = this.mapOn && this.settings.trackMap;
  }

  private applyMotion() {
    const on = this.reducedMotion;
    this.chase.reduceMotion = on;
    this.ui.setReducedMotion(on);
    this.ui.setToggle('motion', on);
  }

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

  private kartLook(): KartLook {
    return { livery: this.settings.kartLivery, number: this.settings.kartNumber, plate: this.settings.kartPlate ? this.board.boardName() : null };
  }

  /** Colours for the player and their rivals: the player's pick, then the rest. */
  private colorOrder(): number[] {
    const mine = this.settings.kartColor;
    return [mine, ...KART_COLORS.map((_, i) => i).filter((i) => i !== mine)];
  }

  /** `looks`: live rivals' livery, number and plate, by racer (the player's own comes from Settings) */
  private newSim(specs: RacerSpec[], opts: { laps: number; countdown: number; rubberBand?: boolean; easy?: boolean; boxRespawn?: number; gridSize?: number; rampage?: boolean; startAt?: number; gridBack?: number; boxes?: ItemBox[]; checkpoints?: number }, looks: (KartLook | null)[] = []) {
    const w = this.world;
    this.sim = new RaceSim(w.path, w.walls, w.track.pads, specs, { checkpoints: CHECKPOINTS, ...opts });
    for (const m of this.models) {
      this.scene.remove(m.root);
      m.dispose();
    }
    if (this.crowd) {
      this.scene.remove(this.crowd.group);
      this.crowd.dispose();
    }
    // a full model is ~40 draw calls: the CPU karts of a Rampage (127) or a race (7) are instanced
    this.crowd = opts.rampage || (this.screen === 'race' && specs.some((s) => s.ai)) ? new CrowdKarts() : null;
    if (this.crowd) this.scene.add(this.crowd.group);
    this.models = specs.map((s, i) => {
      if (this.crowd && s.ai) return this.crowd.add(KART_COLORS[s.color] ?? KART_COLORS[0]!);
      // the player's own kart wears their livery and number; live rivals wear theirs; AI rivals stay plain
      const mine = s.ai === null && !s.remote;
      const m = new KartModel(KART_COLORS[s.color] ?? KART_COLORS[0]!, false, mine ? this.kartLook() : looks[i] ?? null);
      this.scene.add(m.root);
      return m;
    });
    this.crowd?.build();
    this.views = specs.map(() => createKartState());
    if (this.boxView) {
      this.scene.remove(this.boxView.group);
      this.boxView.dispose();
    }
    this.boxView = new ItemBoxView(this.sim.boxes);
    this.scene.add(this.boxView.group);
    this.skids.clear();
    this.chase.snap();
  }

  /** Title screen: everyone (including "you") driven by the AI, round and round. */
  private setupAttract() {
    const colors = this.colorOrder();
    const rivals = rivalSpecs('hard', colors.slice(1)).slice(-3);
    this.newSim(
      [{ name: 'You', color: colors[0]!, ai: ATTRACT_DRIVER }, ...rivals],
      { laps: 999, countdown: 0.01 },
    );
  }

  /** Switch track from the title screen. */
  selectTrack(id: string) {
    if (id === this.world.def.id) return;
    // a daily is never the saved track: tomorrow it's another
    this.daily = dailyDate(id);
    // nor is a cup's own track
    this.cupTrack = cupTrack(id) ?? null;
    if (!this.daily && !this.cupTrack) {
      this.settings.trackId = id;
      saveSettings(this.settings);
    }
    this.board.resetRung();
    this.loadTrack(this.currentTrackDef());
    // keep the setup screen's picker in step when a challenge or Random picks the track
    this.setup.syncTrack(id);
  }

  // ---------------------------------------------------------------- flow

  /**
   * Compile every shader before the first frame, in parallel where the
   * browser supports it, instead of stalling the first render for it.
   */
  async prepare() {
    try {
      await this.renderer.compileAsync(this.scene, this.chase.camera);
    } catch (e) {
      console.info('Shader precompile skipped', e);
    }
  }

  showTitle() {
    this.toTitle();
    // the owner's device: ?creator=<CREATOR_KEY> (or =off)
    if (takeCreatorParam(params)) {
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      void this.creator.checkKey(this.world.def.id);
    }
    // a challenge link: ?c=KQXT
    const code = normalizeCode(params.get('c'));
    if (code) {
      params.delete('c');
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      void this.challenge.openCode(code);
    }
    // a daily's link: ?daily=2026-12-16 opens that day's board
    const day = params.get('daily');
    if (day !== null) {
      params.delete('daily');
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      if (isOpenDaily(dailyId(day))) this.setup.openDaily(day);
    }
    // a Rampage link: ?rampage opens its board (with ?bot it starts straight away, for e2e and the promo)
    if (params.has('rampage')) {
      params.delete('rampage');
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      if (BOT) this.startRampage();
      else this.setup.openRampage();
    }
    // the driving school: ?school opens the drills (with ?bot, ?school=hairpin has the example driver do that one, for e2e)
    const drill = params.get('school');
    if (drill !== null) {
      params.delete('school');
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      if (BOT && DRILLS.some((d) => d.id === drill)) this.startSchool(drill, false);
      else this.setup.openSchool();
    }
    // a live race invite: ?r=KQXT
    const room = normalizeCode(params.get('r'));
    if (room) {
      params.delete('r');
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      this.live.openCode(room);
    }
  }

  /** The picked cup from its first track. */
  private startGrandPrix() {
    const cup = cupById(this.settings.cup);
    this.gp = new GrandPrix(cup.tracks.map((t) => t.id), cup.id);
    this.cupDone = false;
    this.selectTrack(this.gp.trackId);
    this.startRace('race');
  }

  /** Time Trial All tracks from the first track. */
  private startSeries() {
    this.series = new TrialSeries(this.tracks.map((t) => t.id));
    this.selectTrack(this.series.trackId);
    this.startRace('timetrial');
  }

  /** A Rampage on the Scrapyard (docs/rampage-plan.md): the title's Rampage card, then Play. */
  startRampage() {
    this.startRace('rampage');
  }

  /** A driving school drill; `demo`: the example driver does it first (docs/rivals-school-plan.md, B). */
  startSchool(id: string, demo: boolean) {
    this.school.pick(id, demo);
    this.startRace('school');
  }

  /** Restart (R, or the pause menu): an All tracks run starts over from its first track. */
  private restart() {
    if (this.series && this.gameMode === 'timetrial') this.startSeries();
    else this.startRace(this.gameMode);
  }

  /** To the title screen; `keepRoom`: back to a live room's lobby (it opens on top), not out of it. */
  private toTitle(keepRoom = false) {
    // left the last results before every kart was home: the points as shown
    if (this.screen === 'finished' && this.resultsShown) this.keepTrophy();
    // back to the saved track (a cup's own track is never it)
    this.cupTrack = null;
    this.gp = null;
    this.series = null;
    this.screen = 'title';
    this.paused = false;
    this.ui.setDriftTip(null);
    window.clearTimeout(this.finishTimer);
    if (this.garage.isOpen) this.garage.close();
    this.ui.show('title');
    $('#title .start-here').classList.toggle('hidden', this.settings.played);
    this.rivalAlert.showMap();
    showStarCount(loadSchoolBests());
    if (!BOT) void this.rivalAlert.check();
    this.ui.setRacing(false, this.touch);
    this.ui.showHint(false);
    this.ui.startHint(null);
    this.ui.startCue(false);
    this.ui.warn(null);
    this.ui.boostVignette(false);
    this.ui.setTitlePb(this.pb.totalMs, this.titlePbMedal());
    this.ownGhost.model.setVisible(false);
    this.boardGhost.model.setVisible(false);
    this.boardGhost.placeTag(null, this.chase.camera, { x: 0, z: 0 });
    this.chase.orbit = 0.35;
    this.input.clear();
    this.celebrate = 0;
    document.body.classList.remove('winner');
    if (this.live.inRoom && !keepRoom) this.live.leave();
    this.liveGlue.race = null;
    this.livePauseMenu = false;
    this.liveGlue.endPractice();
    this.liveGlue.stopWatching();
    this.rampage.begin(false);
    this.school.end();
    this.climb.drop();
    schoolHud(null, false);
    this.ui.setRampageHud(false);
    this.rampageClock = undefined;
    // back from practice on another map: the room's track behind the lobby
    if (this.world.def.id !== this.currentTrackDef().id) this.loadTrack(this.currentTrackDef());
    else this.setupAttract();
  }

  /** Lobby → Practice: free laps on a track, friends on the same one shown. */
  private startPractice(map: string) {
    const def = this.tracks.find((t) => t.id === map);
    if (!def) return;
    // not selectTrack: practice doesn't change the saved track
    if (this.world.def.id !== def.id) this.loadTrack(def);
    this.startRace('practice');
  }

  private startRace(mode: GameMode, liveStart?: LiveRaceStart) {
    // don't leave focus on a menu button that is about to hide
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.sound.unlock();
    // Rampage has its own track; not selectTrack: it isn't the saved track
    if (mode === 'rampage' && this.world.def.id !== SCRAPYARD.id) this.loadTrack(SCRAPYARD);
    if (mode === 'school' && this.world.def.id !== SCHOOL.id) this.loadTrack(SCHOOL);
    const climb = mode === 'climb';
    if (climb) {
      const def = this.climb.prepare();
      if (this.world.def.id !== def.id) this.loadTrack(def);
    } else this.climb.drop();
    if (!this.settings.played) {
      this.settings.played = true;
      saveSettings(this.settings);
    }
    this.gameMode = mode;
    this.screen = 'race';
    this.paused = false;
    this.resultsShown = false;
    this.raceFinish = null;
    this.liveGlue.endPractice();
    this.liveGlue.stopWatching();
    this.celebrate = 0;
    window.clearTimeout(this.finishTimer);
    const colors = this.colorOrder();
    const you: RacerSpec = { name: this.settings.name || 'You', color: colors[0]!, ai: null };
    const difficulty = this.settings.difficulty;
    const rampage = mode === 'rampage';
    const climbing = climb ? this.climb.setup(you, colors.slice(1)) : null;
    const cpu = mode === 'race' ? cpuRace(you, difficulty, colors.slice(1)) : null;
    let specs = cpu ? cpu.specs : rampage ? [you, ...rampageRivals(colors.slice(1))] : climbing ? climbing.specs : [you];
    let looks: (KartLook | null)[] = [];
    if (liveStart) {
      // racer 0 is always this phone; the grid slots match the room's seats on every phone
      you.gridSlot = liveStart.slot;
      // rivals drive the colour they picked, even if it's ours: their name tags tell the karts apart
      specs = [you, ...liveStart.rivals.map((r, i): RacerSpec => ({
        name: r.name,
        color: r.color !== null && KART_COLORS[r.color] ? r.color : colors[1 + i]!,
        ai: null,
        remote: true,
        gridSlot: r.gridSlot,
      }))];
      // and wear their livery, number and plate
      looks = [null, ...liveStart.rivals.map((r) => lookFrom(r.look))];
    }
    // practice: a kart for every other seat of the room, shown while they practise on this map
    const practiceSeats = mode === 'practice' && this.live.inRoom ? this.live.otherSeats() : [];
    if (mode === 'practice') {
      you.gridSlot = 0;
      specs = [you, ...practiceSeats.map((seat, i): RacerSpec => {
        const c = this.live.slotOf(seat)?.color;
        return { name: this.live.slotOf(seat)?.name ?? '', color: c != null && KART_COLORS[c] ? c : colors[1 + i]!, ai: null, remote: true, gridSlot: 1 + i };
      })];
      looks = [null, ...practiceSeats.map((seat) => lookFrom(this.live.slotOf(seat)?.look))];
    }
    const practice = mode === 'practice';
    // a daily is 1 lap as a Time Trial; raced against CPU karts from Quick race it's 3, like every other track
    const laps = liveStart ? LIVE_LAPS : practice ? 999 : rampage ? RAMPAGE_LAPS : VERSUS.includes(mode) || (mode === 'race' && this.daily) ? CHALLENGE_LAPS : this.world.def.laps;
    const school = mode === 'school';
    this.newSim(specs, school ? this.school.simOptions() : climbing ? climbing.opts : {
      laps,
      countdown: practice ? 0.01 : rampage ? RAMPAGE.countdown : RACE_COUNTDOWN_S,
      ...cpu?.rules,
      easy: cpu?.rules.easy || !!liveStart?.easy,
      gridSize: liveStart?.gridSize ?? (practice ? LIVE_PLAYERS : undefined),
      rampage,
    }, looks);
    this.rampage.begin(rampage);
    if (rampage) {
      // the board to climb arrives while you drive; dropped if this run is gone by then
      const sim = this.sim;
      void this.board.rampageRows().then((rows) => {
        if (this.sim === sim) this.rampage.setBoard(rows);
      });
    }
    this.ui.setRampageHud(rampage);
    this.rampageClock = undefined;
    this.climb.showHud(climb);
    if (school) this.school.begin();
    else this.school.end();
    schoolHud(school ? this.school.drill : null, school && this.school.demo);
    this.liveGlue.begin(liveStart, practice && this.live.inRoom ? practiceSeats : null, this.world.def.id);
    document.body.classList.toggle('practising', practice);
    this.liveGridSize = liveStart?.gridSize ?? 2;
    this.liveEasy = !!liveStart?.easy;
    this.driftTip.reset(this.world.path, !this.settings.driftTip && !BOT && !practice && !rampage && !school);
    this.stuckTip.reset();
    this.ui.setDriftTip(null);
    this.livePauseMenu = false;
    $('#results-gp').classList.add('hidden');
    $('#finish-gap').classList.add('hidden');
    if (this.gp && mode !== 'race') this.gp = null;
    if (this.series && mode !== 'timetrial') this.series = null;
    if (this.series) this.ui.toast(`All tracks · ${this.series.index + 1}/${this.series.trackIds.length} · ${this.world.def.name}`, 2600);
    if (this.gp) this.ui.toast(`${cupById(this.gp.cup).name} · Race ${this.gp.index + 1}/${this.gp.trackIds.length} · ${this.world.def.name}`, 2600);
    if (climb) this.ui.toast(`${this.climb.label} · ${this.world.def.name}`, 2600);
    this.recorder.reset();
    // every mode records (a race's total can go on the leaderboard too), except practice, the school and Climb
    this.replay = practice || school || climb ? null : new ReplayRecorder(this.world.def.id, this.world.ruleset);
    $('#pause [data-action="restart"]').classList.toggle('hidden', mode === 'challenge' || mode === 'live' || climb);
    $('#pause [data-action="quit"]').textContent = school ? 'All drills' : 'Quit to menu';
    this.wrongWay = 0;
    this.chase.orbit = 0;
    this.chase.snap();
    this.input.clear();
    if (this.garage.isOpen) this.garage.close();
    this.ui.show('none');
    this.ui.setRacing(true, this.touch);
    const bestLabel = VERSUS.includes(mode) ? 'To beat' : mode === 'timetrial' && this.daily !== null && this.pb.totalMs === null ? 'Gold' : 'PB';
    this.ui.setHudMode(mode === 'race' || mode === 'live' || climb, specs.length, bestLabel);
    this.ui.resetPlace();
    this.ui.boostVignette(false);
    this.ui.warn(null);
    this.ui.startHint(practice ? null : climb && this.climb.firstRace ? 'Finish in the top 3 to go on' : school ? this.school.drill.goal : this.touch ? 'Tap BOOST right on GO! for a rocket start' : 'Press Shift right on GO! for a rocket start');
    this.ui.startCue(school ? !!this.school.drill.rounds : !practice);
    this.ui.showHint(!this.input.touchActive);
    this.ui.compactHint(false);
    this.ui.setGaps(null, null);
    const mapKarts = this.sim.racers.map((r) => ({ color: hex(KART_COLORS[r.spec.color]?.body ?? 0xffffff), you: r === this.sim.player }));
    this.trackMap.setup(this.world.path, mapKarts);
    this.mapOn = !practice && !school;
    this.applyTrackMap();
    this.stripTimer = 0;
    this.boostIdle = 0;
    // once a run, not every race of it
    if (!climb || this.climb.firstRace) {
      this.comboTips.clear();
      this.itemHintShown = false;
    }
    document.body.classList.remove('winner');
  }

  private setPaused(p: boolean) {
    if (this.screen !== 'race') return;
    // a live race can't stop for one player: the menu opens, the kart coasts
    this.paused = p && this.gameMode !== 'live';
    this.livePauseMenu = p && this.gameMode === 'live';
    if (p) this.ui.setDriftTip(null);
    if (p) $('#pause-info').textContent = this.pauseInfo();
    this.ui.overlay('pause', p);
    this.input.clear();
    this.lastFrame = performance.now();
  }

  /** "Meadow Loop · Lap 2/3 · 2nd of 4" for the pause menu. */
  private pauseInfo(): string {
    if (this.gameMode === 'practice') return `Practice · ${this.world.def.name}`;
    if (this.gameMode === 'rampage') return `Rampage · ${this.world.def.name} · ${this.rampageClock ?? clockText(RAMPAGE.seconds)} left`;
    if (this.gameMode === 'school') return `Driving school · ${this.school.drill.name}`;
    const parts = [this.gameMode === 'climb' ? this.climb.label : this.world.def.name];
    const race = this.race;
    if (race) parts.push(`Lap ${Math.min(race.lap, race.config.laps)}/${race.config.laps}`);
    const n = this.racers.length;
    if (n > 1) parts.push(`${UI.ordinal(this.liveGlue.race ? this.liveGlue.livePlace() : this.player.place)} of ${n}`);
    return parts.join(' · ');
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
    this.advanceRaceFinish();
    const lr = this.liveGlue.race;
    if (lr && !lr.started && this.screen === 'race') {
      const late = (Date.now() - lr.countdownAt) / 1000;
      if (late < 0) {
        // both phones wait for the room's start time
        this.accumulator = 0;
        this.render(dt);
        return;
      }
      lr.started = true;
    }
    if (lr && lr.started && this.screen !== 'title') {
      // A live race runs on the wall clock, not on frames: a slow or busy phone
      // catches up instead of falling behind its rival (a late start too).
      this.accumulator = (Date.now() - lr.countdownAt) / 1000 - lr.ticks * STEP;
      let steps = 0;
      while (this.accumulator >= STEP && steps < MAX_STEPS * 6) {
        this.tick(STEP);
        lr.ticks++;
        this.accumulator -= STEP;
        steps++;
      }
      this.accumulator = Math.min(this.accumulator, STEP);
      this.render(dt);
      this.watchPerformance(dt);
      return;
    }
    if (!this.paused) {
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= STEP && steps < MAX_STEPS) {
        this.tick(STEP);
        this.accumulator -= STEP;
        steps++;
      }
      if (steps === MAX_STEPS) this.accumulator = 0;
    }
    this.render(this.paused ? 0 : dt);
    this.watchPerformance(dt);
  }

  private tick(dt: number) {
    const p0 = this.player;
    const driving = this.screen === 'race' && p0.finishTime === null;
    const recording = this.replay && driving;
    // Quantized like a replay stores it, so the recording reproduces exactly
    // (the ?bot autopilot too: the e2e test submits its time trial).
    const schooled = this.gameMode === 'school' && this.screen === 'race';
    const playerInput = !driving
      ? null
      : this.livePauseMenu
        ? IDLE_INPUT
        : schooled && (BOT || this.school.demo)
          ? this.school.drive(dt, this.school.demo)
          : quantizeInput(BOT ? (this.gameMode === 'rampage' ? huntInput(this.sim, p0) : this.sim.driveLike(p0, { itemSkill: BOT_ITEM_SKILL })) : this.input.read());
    const glue = this.liveGlue;
    if (glue.race) glue.feedRival(glue.race);
    if (glue.practice) glue.feedPractice(glue.practice);
    if (schooled) this.school.launch();
    const events = this.sim.step(dt, playerInput);
    if (glue.race) {
      glue.sendPose(glue.race);
      glue.updateFinishGap(glue.race);
      glue.updateWatching();
    }
    if (glue.practice) glue.sendPracticePose(glue.practice);
    // as given, before Easy's nudge: the re-run nudges it again
    if (recording) this.replay!.record(this.player.givenInput);
    if (this.screen !== 'title') {
      for (const e of events) {
        this.onSimEvent(e);
        if (this.rampage.onEvent(e) && this.screen === 'race') this.finishRampage();
      }
      const over = schooled && this.school.tick(dt, events);
      const p = this.player;
      if ((this.gameMode === 'timetrial' || schooled) && p.race.phase === 'racing') {
        const k = p.kart;
        this.recorder.record(p.race.raceTime, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, drift: k.driftDir });
      }
      if (over) this.finishDrill();
      if (this.gameMode === 'climb' && this.screen === 'race') this.climb.tick(dt);
      if (this.screen === 'race' && p.race.phase === 'racing') this.checkWrongWay(dt);
      this.updateDriftTip(dt);
      // keep the results list fresh as rivals cross the line
      if (this.resultsShown && this.gameMode === 'race' && events.some((e) => e.kind === 'race' && e.e.type === 'finish')) {
        this.showRaceResults();
      }
    }
    this.time += dt;
  }

  /** First race only: "Hold DRIFT + steer" as the first hairpin comes up. Any race: "Hold BRAKE to reverse" when stuck. */
  private updateDriftTip(dt: number) {
    const p = this.player;
    const on = this.screen === 'race' && !this.paused && p.race.phase === 'racing' && p.race.lap === 1;
    if (on && this.driftTip.update(this.sim.progress(p), p.kart.driftDir !== 0, dt)) {
      this.settings.driftTip = true;
      saveSettings(this.settings);
    }
    // stopped mid-race (nosed into a barrier): how to reverse, every time; it wins over the drift tip
    const k = p.kart;
    const live = this.screen === 'race' && !this.paused && p.race.phase === 'racing' && p.finishTime === null && !BOT;
    const stuck = this.stuckTip.update(Math.hypot(k.vx, k.vz), live, dt);
    // BRAKE pops up while stuck, and stays while it's held or the kart backs off
    this.input.popBrake(live && (stuck || this.input.brakeHeld || forwardSpeed(k) < -0.5));
    if (stuck) {
      const tip = stuckTip(this.input.touchActive);
      this.ui.setDriftTip(tip.text, tip.cue, true);
      return;
    }
    if (this.gameMode === 'school') {
      const say = this.screen === 'race' && !this.paused ? this.school.coach() : null;
      this.ui.setDriftTip(say?.text ?? null, say?.cue ?? null, true);
      schoolStatus(this.school.run?.status ?? '');
      return;
    }
    // the first Rampage: how to score, over the kart for the first seconds after GO
    const run = this.gameMode === 'rampage' && this.screen === 'race' && !this.settings.rampageTip ? this.sim.rampage : undefined;
    if (run && p.race.phase === 'racing' && run.steps >= RAMPAGE_TIP.seconds / STEP) {
      this.settings.rampageTip = true;
      saveSettings(this.settings);
    }
    if (run && !this.paused && p.race.phase === 'racing' && !this.settings.rampageTip) {
      this.ui.setDriftTip(RAMPAGE_TIP.text, null);
      return;
    }
    this.ui.setDriftTip(on && this.driftTip.showing ? driftTipText(this.input.touchActive) : null);
  }

  private onSimEvent(ev: SimEvent) {
    const mine = ev.racer === this.player.index;
    switch (ev.kind) {
      case 'kart':
        if (mine) this.onKartEvent(ev.e);
        break;
      case 'race':
        if (mine) this.onRaceEvent(ev.e);
        break;
      case 'start':
        if (mine) this.onStart(ev.e);
        break;
      case 'item':
        if (ev.e === 'pickup' && ev.box !== undefined) this.effects.boxBurst(ev.box);
        if (mine && this.screen === 'race' && ev.e === 'pickup') {
          this.sound.pickup();
          this.boostPrompt(this.sim.player!.items);
        }
        if (mine && this.screen === 'race' && ev.e === 'use') {
          this.boostIdle = 0;
          if ((ev.level ?? 1) >= 2 && !this.settings.comboDone && !(this.gameMode === 'school' && this.school.demo)) {
            this.settings.comboDone = true;
            saveSettings(this.settings);
          }
          if (ev.level === 2) this.ui.callout('DOUBLE BOOST!', 'big', 900);
          else if (ev.level === 3) this.ui.callout('TRIPLE BOOST!', 'big', 1100);
        }
        break;
      case 'bump':
        if (mine && this.screen === 'race') {
          this.sound.bump(ev.impact);
          this.chase.addShake(Math.min(1, ev.impact / (ev.withKart ? 15 : 25)));
        }
        break;
      case 'unstick':
        if (mine && this.screen === 'race') {
          this.chase.snap();
          this.blinkUntil = this.time + 0.9;
        }
        break;
    }
  }

  /** Words on screen when a box is picked up: how to fire it (once a race), and how to combo (until the first X2). */
  private boostPrompt(items: number) {
    // the coach has its own words
    if (this.gameMode === 'school') return;
    const touch = this.input.touchActive;
    if (items >= 2 && !this.settings.comboDone && !this.comboTips.has(items)) {
      this.comboTips.add(items);
      this.ui.toast(items === 2 ? `2 boosts! ${touch ? 'Tap' : 'Press'} twice fast for X2` : `3 boosts! ${touch ? 'Tap' : 'Press'} 3 times fast for X3`, 2200);
    } else if (items === 1 && !this.itemHintShown) {
      this.itemHintShown = true;
      this.ui.toast(touch ? 'Boost ready! Tap BOOST' : 'Boost ready! Press Shift', 1800);
    }
  }

  private onStart(r: StartResult) {
    this.ui.startHint(null);
    this.ui.startCue(false);
    const words = this.gameMode === 'school' ? this.school.startWords() : null;
    if (words !== null) {
      if (r.grade === 'early') this.sound.stall();
      else if (r.boost > 0) this.sound.boost();
      if (words) this.ui.toast(words, 1100);
      return;
    }
    if (r.grade === 'early') {
      this.sound.stall();
      this.ui.toast('Too early! Engine stalled', 1300);
    } else if (r.boost > 0) {
      this.sound.boost();
      this.ui.toast(r.grade === 'perfect' ? 'PERFECT START!' : 'Good start!', 1300);
    }
  }

  private checkWrongWay(dt: number) {
    const p = this.player;
    const f = this.world.path.frameAt(p.proj.s);
    const dot = Math.sin(p.kart.yaw) * f.tx + Math.cos(p.kart.yaw) * f.tz;
    const speed = forwardSpeed(p.kart);
    const wrong = (dot < -0.3 && speed > 2) || (dot > 0.3 && speed < -2);
    this.wrongWay = wrong ? this.wrongWay + dt : 0;
    this.ui.warn(this.wrongWay > 0.8 ? 'WRONG WAY!' : null);
  }

  private onKartEvent(e: KartEvent) {
    if (this.screen !== 'race') return;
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

  /** What is being raced, for the anonymous counts; null in practice and the driving school. */
  private raceKind(): RaceKind | null {
    switch (this.gameMode) {
      case 'race': return this.gp ? 'grand-prix' : 'quick-race';
      case 'timetrial': return this.series ? 'all-tracks' : this.daily ? 'daily' : 'time-trial';
      case 'rampage': return 'rampage';
      case 'climb': return 'climb';
      case 'live': return 'online';
      case 'challenge':
      case 'creator': return 'challenge';
      default: return null;
    }
  }

  private trackRace(event: GameEvent) {
    const kind = this.raceKind();
    if (kind) trackEvent(event, kind);
  }

  private onRaceEvent(e: RaceEvent) {
    const race = this.player.race;
    const tt = this.gameMode === 'timetrial';
    const solo = this.gameMode !== 'race' && this.gameMode !== 'live' && this.gameMode !== 'climb';
    switch (e.type) {
      case 'countdown':
        this.ui.callout(String(e.value), 'big', 900);
        this.sound.countdown(false);
        break;
      case 'go':
        this.ui.callout('GO!', 'big', 800);
        this.sound.countdown(true);
        // a Climb counts once, not every race
        if (this.gameMode !== 'climb' || this.climb.firstRace) this.trackRace('race-started');
        break;
      case 'lap': {
        // a Rampage or a drill has no laps to speak of
        if (this.gameMode === 'rampage' || this.gameMode === 'school') break;
        this.sound.lap(e.best);
        this.ui.compactHint(true);
        if (this.gameMode === 'practice') {
          // practice keeps no time and says nothing at a lap
          break;
        }
        // the split against the run being chased: your PB, the challenge leader's or the creator's
        if (solo) {
          const splits = ghostSplits(this.chasedRun());
          const at = splits?.[race.lapTimes.length - 1];
          if (at !== undefined) this.ui.setSplit(race.lapTimes.reduce((a, b) => a + b, 0) - at);
        }
        if (race.phase !== 'finished') {
          const next = race.lap;
          this.ui.callout(next === race.config.laps ? 'FINAL LAP' : `LAP ${next}`, 'small', 1100);
        }
        break;
      }
      case 'finish': {
        this.sound.finish();
        this.screen = 'finished';
        if (this.gameMode === 'climb') {
          this.finishClimbRace();
          break;
        }
        this.lastResult = { totalMs: e.totalMs, lapTimes: e.lapTimes, replay: this.replay?.finish(), board: this.board.boardRun() ?? undefined, kind: this.raceKind() ?? undefined };
        this.trackRace('race-finished');
        this.replay = null;
        this.startRaceFinish();
        const lr = this.liveGlue.race;
        if (lr) {
          lr.finishedAt = Date.now();
          this.live.finished(e.totalMs, e.lapTimes, this.lastResult.replay);
          this.liveGlue.recordHeadToHead(lr, e.totalMs);
        }
        const place = lr ? this.liveGlue.livePlace() : this.player.place;
        this.ui.callout(solo ? 'FINISH!' : place === 1 ? 'YOU WIN!' : `${UI.ordinal(place)}!`, 'big', 1600);
        if (!solo && place <= 3) this.celebrate = place === 1 ? 3 : 1.5;
        const dailyEarned = tt && this.daily !== null ? dailyMedalFor(e.totalMs, this.world.path.length) : null;
        const prevDailyMedal = tt && this.daily !== null && this.pb.totalMs !== null ? dailyMedalFor(this.pb.totalMs, this.world.path.length).medal : null;
        if (dailyEarned?.medal === 'gold' && prevDailyMedal !== 'gold') this.celebrate = 2;
        let newPb = false;
        if (tt) {
          newPb = this.pb.totalMs === null || e.totalMs < this.pb.totalMs;
          if (newPb) {
            this.pb.totalMs = e.totalMs;
            this.pb.bestLapMs = null;
            savePersonalBest(this.world.def.id, this.world.ruleset, this.pb);
            // the PB run becomes the ghost to beat
            this.ghostLap = this.recorder.finish(e.totalMs, e.lapTimes);
            save(`ghostrun:${this.world.def.id}:${this.world.ruleset}`, this.ghostLap);
          }
        }
        this.ui.warn(null);
        this.chase.orbit = 0.25;
        window.clearTimeout(this.finishTimer);
        this.ui.showHint(false);
        this.ui.setBoost(0);
        this.finishTimer = window.setTimeout(() => {
          if (this.screen !== 'finished') return;
          this.ui.setRacing(false, this.touch);
          this.ui.boostVignette(false);
          this.resultsShown = true;
          const replay = this.lastResult?.replay;
          // the owner's device keeps the creator's ghost up to date
          if (this.gameMode === 'challenge' || (tt && !this.daily)) void this.creator.offer(this.world.def.id, e.lapTimes, replay);
          if (this.gameMode === 'creator') {
            void this.creator.finished(e.lapTimes, replay);
          } else if (this.gameMode === 'challenge') {
            void this.challenge.finished(e.lapTimes, replay);
          } else if (this.gameMode === 'live') {
            // the board first: it resets the status line the live note goes in
            this.board.offerBoard();
            this.liveGlue.showLiveResults();
            // others still racing: watch them, the results in a corner until everyone is home
            this.liveGlue.startWatching();
          } else if (tt) {
            this.ui.showResults(e.totalMs, e.lapTimes, newPb);
            // a daily shares its card instead (challenges are 3 laps of a fixed track)
            const daily = this.daily !== null;
            if (dailyEarned) this.ui.showMedal(dailyEarned.medal, dailyMedalNextText(dailyEarned.next));
            this.ui.challengeFriend(!daily, newPb);
            $('#results-daily-share').classList.toggle('hidden', !daily);
            // a daily always has Share on top, Race again second; else Share is yellow after a new best
            $('#results-daily-share').classList.toggle('primary', daily);
            $('#results-again').classList.toggle('primary', !daily && !newPb);
            this.ui.setResultsSub(this.daily ? `Daily · ${dailyLabel(this.daily)}` : `Time Trial · ${this.world.def.name}`);
            if (this.series) this.board.showSeriesResults(e.lapTimes, replay);
            this.board.offerBoard();
            const rung = this.board.rung;
            if (rung && rung.trackId === this.world.def.id && e.totalMs < rung.totalMs) {
              $('#submit-status').textContent = `You beat ${rung.name}'s time!`;
            }
            // the ladder: after a new best, Race again races the next time up
            if (newPb && this.board.rungPick === 'auto') void this.board.showBoard();
            const run = this.lastResult;
            const stillShowing = () => this.lastResult === run && this.screen === 'finished' && this.gameMode === 'timetrial';
            if (!this.series && !this.daily) void this.creator.offerFromTimeTrial(this.world.def.id, e.lapTimes, replay, stillShowing);
          } else {
            this.showRaceResults();
            this.board.offerBoard();
          }
        }, 1700);
        break;
      }
      default:
    }
  }

  /** A Rampage's clock (and any overtime) is up: TIME!, the autopilot takes the kart, then the results. */
  private finishRampage() {
    this.sound.finish();
    this.screen = 'finished';
    const run = this.rampage.finish();
    // posts to the Rampage board by points (BoardFlow.offerBoard) once the results show
    this.lastResult = { totalMs: RAMPAGE_RUN_MS, lapTimes: [RAMPAGE_RUN_MS], replay: this.replay?.finish(), board: { mode: 'rampage' }, score: run.score, takedowns: run.takedowns, seconds: run.seconds, kind: 'rampage' };
    this.trackRace('race-finished');
    this.replay = null;
    this.ui.callout('TIME!', 'big', 1600);
    if (run.newBest) this.celebrate = 2;
    this.ui.warn(null);
    this.ui.setDriftTip(null);
    this.chase.orbit = 0.25;
    window.clearTimeout(this.finishTimer);
    this.ui.showHint(false);
    this.ui.setBoost(0);
    this.finishTimer = window.setTimeout(() => {
      if (this.screen !== 'finished') return;
      this.ui.setRacing(false, this.touch);
      this.ui.boostVignette(false);
      this.resultsShown = true;
      this.ui.showRampageResults({ ...run, trackName: this.world.def.name });
      this.board.offerBoard();
      // quick, so another go is a tap away
    }, 1100);
  }

  /** Home in a Climb race: your place is final, so straight to the ladder, or the run's results. */
  private finishClimbRace() {
    const result = this.climb.finish();
    this.lastResult = null;
    this.replay = null;
    if (this.climb.run!.over) this.trackRace('race-finished');
    this.ui.callout(result.place === 1 ? 'YOU WIN!' : `${UI.ordinal(result.place)}!`, 'big', 1400);
    if (result.through) this.celebrate = result.place === 1 ? 3 : 1.5;
    this.ui.warn(null);
    this.ui.setDriftTip(null);
    this.ui.showHint(false);
    this.ui.setBoost(0);
    this.chase.orbit = 0.25;
    window.clearTimeout(this.finishTimer);
    this.finishTimer = window.setTimeout(() => {
      if (this.screen !== 'finished') return;
      this.ui.setRacing(false, this.touch);
      this.ui.boostVignette(false);
      this.resultsShown = true;
      this.climb.show(result);
    }, 1500);
  }

  /** A driving school drill is over: its stars, then the result. After a demo it's straight your turn. */
  private finishDrill() {
    this.screen = 'finished';
    this.ui.warn(null);
    this.ui.setDriftTip(null);
    this.ui.showHint(false);
    this.ui.setBoost(0);
    this.chase.orbit = 0.25;
    window.clearTimeout(this.finishTimer);
    const drill = this.school.drill;
    if (this.school.demo) {
      this.ui.callout('YOUR TURN!', 'big', 1300);
      this.finishTimer = window.setTimeout(() => {
        if (this.screen === 'finished') this.startSchool(drill.id, false);
      }, 1300);
      return;
    }
    const r = this.school.finish();
    if (r.stars) this.sound.finish();
    if (r.stars === 3) this.celebrate = 2;
    if (r.stars && !this.settings.driftTip) {
      this.settings.driftTip = true;
      saveSettings(this.settings);
    }
    this.ui.callout(['NOT YET!', 'ONE STAR!', 'TWO STARS!', 'THREE STARS!'][r.stars]!, 'big', 1000);
    this.finishTimer = window.setTimeout(() => {
      if (this.screen !== 'finished') return;
      this.ui.setRacing(false, this.touch);
      this.ui.boostVignette(false);
      this.resultsShown = true;
      showSchoolResult(this.ui, r, this.school.next);
    }, 900);
  }

  /** Quick race / Grand Prix vs the CPU: start re-running the rest of the race from your replay. */
  private startRaceFinish() {
    const replay = this.lastResult?.replay;
    this.raceFinish = null;
    if (this.gameMode !== 'race' || !replay || this.sim.racers.length < 2) return;
    const w = this.world;
    this.raceFinish = new RaceFinish(w.path, w.walls, w.track.pads, replay, {
      laps: this.sim.opts.laps,
      difficulty: this.settings.difficulty,
    });
  }

  /** A slice of the background re-run each frame; once done, the results fill in every time. */
  private advanceRaceFinish() {
    const f = this.raceFinish;
    if (!f || f.done) return;
    if (!f.advance(RACE_FINISH_STEPS)) return;
    const totals = f.totals();
    // a re-run that doesn't reproduce your own time is no use: wait for the karts instead
    if (totals[0] !== this.lastResult?.totalMs) {
      this.raceFinish = null;
      return;
    }
    if (this.resultsShown && this.gameMode === 'race') this.showRaceResults();
  }

  /** Each racer's total: crossed the line, or worked out by the background re-run. */
  private totalOf(r: Racer): number | null {
    if (r.finishTime !== null) return r.race.lapTimes.reduce((a, b) => a + b, 0);
    const f = this.raceFinish;
    return f?.done ? f.totals()[r.index] ?? null : null;
  }

  /** Finishing order, the re-run's finishers in by their times. */
  private raceStandings(): Racer[] {
    const live = this.sim.standings();
    const t = (r: Racer) => this.totalOf(r) ?? Infinity;
    // stable: karts still racing keep their order on the road
    return live.map((r, i) => ({ r, i })).sort((a, b) => t(a.r) - t(b.r) || a.i - b.i).map((x) => x.r);
  }

  /** Your place in the Grand Prix so far (1-based). */
  private cupPlace(): number {
    return (this.gp?.standings().findIndex((r) => r.key === 'you') ?? -1) + 1;
  }

  /** A finished cup's trophy, kept once. */
  private keepTrophy() {
    if (!this.gp?.isLast || this.cupDone) return;
    this.cupDone = true;
    awardTrophy(this.gp.cup, this.settings.difficulty, this.cupPlace());
  }

  private showRaceResults() {
    const racers = this.raceStandings();
    const standings = racers.map((r) => ({
      name: r.spec.name,
      color: r.spec.color,
      timeMs: this.totalOf(r),
      you: r === this.player,
    }));
    this.ui.showRaceResults(standings, this.player.race.lapTimes);
    const gp = this.gp;
    if (!gp) return;
    const key = (r: Racer) => (r === this.player ? 'you' : r.spec.name);
    gp.setResult(racers.map(key));
    const rows = gp.standings().map((row) => {
      const r = racers.find((x) => key(x) === row.key);
      return { name: row.key, color: r?.spec.color ?? 0, points: row.points, gained: row.gained, you: row.key === 'you' };
    });
    const cup = cupById(gp.cup);
    this.ui.showGrandPrix({ title: gp.isLast ? 'Final points' : `${cup.name} · after race ${gp.index + 1} of ${gp.trackIds.length}`, rows });
    if (!gp.isLast) {
      this.ui.resultButtons('Next race', false);
      return;
    }
    const place = this.cupPlace();
    // every kart's time is known (moments after you finish): the points stand
    if (racers.every((r) => this.totalOf(r) !== null)) this.keepTrophy();
    this.ui.resultButtons(place === 1 ? 'Next cup' : 'Try again', false);
    const level = this.settings.difficulty;
    this.ui.showCupResult({
      title: place === 1 ? `You won the ${cup.name}!` : `${UI.ordinal(place)} in the ${cup.name}`,
      sub: `${level[0]!.toUpperCase()}${level.slice(1)} · ${gp.trackIds.length} races`,
      trophy: trophyFor(place),
    });
    document.body.classList.toggle('winner', place === 1);
  }

  /** A kart in a new colour or look (a practising friend's). */
  private remodel(r: Racer, color: number, look: KartLook | null) {
    r.spec = { ...r.spec, color };
    const old = this.models[r.index]!;
    this.scene.remove(old.root);
    old.dispose();
    const m = new KartModel(KART_COLORS[color]!, false, look);
    this.scene.add(m.root);
    this.models[r.index] = m;
  }

  // ---------------------------------------------------------------- render

  private render(dt: number) {
    const alpha = this.paused ? 1 : this.accumulator / STEP;
    for (const r of this.sim.racers) {
      const k = r.kart;
      const v = this.views[r.index]!;
      Object.assign(v, k);
      v.x = r.prev.x + (k.x - r.prev.x) * alpha;
      v.y = r.prev.y + (k.y - r.prev.y) * alpha;
      v.z = r.prev.z + (k.z - r.prev.z) * alpha;
      let dy = k.yaw - r.prev.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      v.yaw = r.prev.yaw + dy * alpha;
      const model = this.models[r.index]!;
      this.rampage.adjustView(r, v);
      model.update(v, dt, this.time);
      if (r === this.player && this.blinkUntil > 0) {
        const off = this.time < this.blinkUntil && !this.reducedMotion && Math.floor(this.time * 10) % 2 === 0;
        model.setVisible(!off);
        if (this.time >= this.blinkUntil) this.blinkUntil = 0;
      }
      // a practice kart for a seat that isn't on this map stays hidden, effects too
      if (dt > 0 && model.root.visible) this.effects.emitEffects(r, v, model as KartModel, dt); // reads only what a KartView has
    }

    this.rampage.render(dt, this.time);
    const p = this.player;
    const v = this.views[this.liveGlue.cameraRacer().index]!;
    this.chase.lookBack = this.screen === 'race' && !this.paused && this.input.lookBack;
    this.updateGhost(dt);
    this.chase.update(v, dt, this.time);
    // after the camera and the wrecks have moved
    this.crowd?.sync(this.chase.camera, this.time);
    this.liveGlue.updateRivalTag();
    this.world.track.update(this.time);
    this.boxView?.update(this.time, dt, this.chase.camera.position);
    this.world.scenery.update(this.time, this.chase.camera.position);
    if (dt > 0 && this.celebrate > 0) {
      this.celebrate = Math.max(0, this.celebrate - dt);
      this.effects.confetti(v, dt);
    }
    this.sparks.update(dt, 9);
    this.smoke.update(dt, -1.5);

    // Sun and its shadow box follow the player
    this.sun.position.set(v.x + 40, 70, v.z + 25);
    this.sun.target.position.set(v.x, 0, v.z);

    const k = p.kart;
    const racing = this.screen === 'race';
    const speedRatio = forwardSpeed(k) / TUNING.maxSpeed;
    this.sound.updateEngine(
      Math.abs(speedRatio),
      p.lastInput.throttle,
      k.driftDir !== 0 ? k.driftLevel : -1,
      (racing || this.screen === 'finished') && !this.paused,
    );

    if (racing) {
      const r = p.race;
      this.ui.updateHud({
        lap: r.lap,
        laps: r.config.laps,
        raceMs: r.raceTime * 1000,
        speedKmh: (forwardSpeed(k) >= 0 ? horizontalSpeed(k) : 0) * 3.6,
        targetMs:
          this.gameMode === 'challenge'
            ? this.challenge.leaderTotalMs
            : this.gameMode === 'creator'
              ? this.creator.totalMs
              : this.gameMode === 'timetrial' && this.daily !== null && this.pb.totalMs === null
                ? dailyMedals(this.world.path.length)[2].ms
                : this.pb.totalMs,
        driftLevel: k.driftDir !== 0 ? k.driftLevel : 0,
        clock: this.rampageClock,
      });
      if (this.gameMode === 'race' || this.gameMode === 'live' || this.gameMode === 'climb') this.ui.setPlace(p.place);
      this.ui.setItems(p.items);
      const level = k.boostTime > 0 && k.boostStrength > 1.3 ? 3 : k.boostTime > 0 && k.boostStrength > 1.1 ? 2 : 1;
      const next = p.comboTimer > 0 && p.items > 0 && p.comboLevel < 3 ? p.comboLevel + 1 : 0;
      this.ui.setCombo(next, level);
      // nudge a player who sits on stored boosts: a TAP! bubble on the button
      this.boostIdle = p.items > 0 && !this.school.saving && r.phase === 'racing' && k.boostTime <= 0 ? this.boostIdle + dt : 0;
      const key = this.input.touchActive ? 'TAP!' : 'SHIFT!';
      this.ui.setItemTip(next > 1 ? 'AGAIN!' : this.boostIdle > 3 ? key : null);
      this.ui.boostVignette(k.boostPower > 0.3, level);
      // the key guide stays up on keyboards (and goes if they switch to touch)
      this.ui.showHint(!this.input.touchActive);
      this.ui.setBoost(k.boostTime > 0 ? Math.min(1, k.boostTime / ITEM_RULES.maxStack) : 0);
      this.updateStrip(dt);
    }

    this.renderer.render(this.scene, this.chase.camera);
  }

  /**
   * The track map (every kart, the next tight corner) and the time gap to the
   * kart just ahead and just behind.
   */
  private updateStrip(dt: number) {
    const sim = this.sim;
    const p = this.player;
    if (this.mapOn && this.settings.trackMap) this.trackMap.update(sim.racers.map((r) => r.kart), p.proj.s);
    this.stripTimer -= dt;
    if (this.stripTimer > 0 || (this.gameMode !== 'race' && this.gameMode !== 'live' && this.gameMode !== 'climb')) return;
    this.stripTimer = 0.25; // gaps update a few times a second so they're readable
    const order = sim.standings();
    const i = order.indexOf(p);
    // seconds at the player's current pace (at least a jog, so it never blows up)
    const pace = Math.max(15, horizontalSpeed(p.kart));
    const gap = (r: Racer | undefined) =>
      r && p.race.phase === 'racing' ? { name: r.spec.name, color: r.spec.color, s: Math.abs(sim.progress(r) - sim.progress(p)) / pace } : null;
    this.ui.setGaps(gap(order[i - 1]), gap(order[i + 1]));
  }

  /** The whole run a solo race chases: the challenge leader's, the creator's, or your PB. */
  private chasedRun(): GhostLap | null {
    return this.gameMode === 'challenge' ? this.challenge.ghost : this.gameMode === 'creator' ? this.creator.ghost : this.gameMode === 'school' ? this.school.ownBest : this.ghostLap;
  }

  private updateGhost(dt: number) {
    const race = this.race;
    // a challenge races the leader's ghost, racing the creator theirs; a time trial, your PB run and a board time
    const g = this.chasedRun();
    const on = !!race && this.settings.ghost && this.screen === 'race' && this.gameMode !== 'race' && this.gameMode !== 'live'
      && this.gameMode !== 'practice' && this.gameMode !== 'rampage' && this.gameMode !== 'climb' && race.phase === 'racing';
    // ghosts are whole runs: they play from GO
    const t = race?.raceTime ?? 0;
    this.ownGhost.update(g, t, on, dt, this.time);
    const rung = this.gameMode === 'timetrial' && this.board.rung?.trackId === this.world.def.id ? this.board.rung : null;
    const example = this.gameMode === 'school' ? this.school.example : null;
    this.boardGhost.update(example ?? rung?.lap ?? null, t, on, dt, this.time);
    this.boardGhost.placeTag(on && example ? 'Example' : on && rung ? rung.name : null, this.chase.camera, this.views[this.player.index]!);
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
