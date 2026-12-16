import {
  Color, DirectionalLight, Fog, HemisphereLight, PCFSoftShadowMap, Scene, Vector3, WebGLRenderer,
} from 'three';
import { Sound } from './audio/sound';
import { Input, isTouchDevice } from './core/input';
import { ChaseCamera } from './render/chaseCamera';
import { ItemBoxView } from './render/itemBoxes';
import { COMBO_PINK, COMBO_PURPLE, DRIFT_COLORS, ParticleSystem, SkidMarks } from './render/effects';
import { KART_COLORS, KartModel, type KartLook, type Livery } from './render/kartModel';
import { buildScenery, type Scenery } from './render/scenery';
import { GhostRecorder, type GhostLap } from './sim/ghost';
import {
  createKartState, forwardSpeed, horizontalSpeed, TUNING, type KartEvent, type KartState,
} from './sim/kartPhysics';
import type { RaceEvent } from './sim/race';
import { RaceSim, type Racer, type RacerSpec, type SimEvent } from './sim/raceSim';
import { rivalSpecs, type Difficulty } from './sim/rivals';
import { GrandPrix } from './sim/grandPrix';
import type { StartResult } from './sim/startBoost';
import { createLeaderboard, cleanName, ScoreRejected, type BoardKind, type ScoreEntry, type ScoreSubmit } from './services/leaderboard';
import { TrialSeries } from './sim/trialSeries';
import { ALL_TRACKS, allTracksRuleset } from './shared/scoreRules';
import { GhostRunner } from './render/ghostRunner';
import { quantizeInput, RACE_COUNTDOWN_S, ReplayRecorder, type Replay } from './sim/replay';
import {
  formatTime, load, loadPersonalBest, loadSavedGhosts, loadSettings, recordHeadToHead, save, savePersonalBest, saveSettings,
  type PersonalBest, type Settings,
} from './services/storage';
import { buildTrack, type BuiltTrack } from './track/buildTrack';
import { TrackPath } from './track/trackPath';
import type { TrackDef } from './track/tracks';
import { PADDOCK } from './track/paddock';
import type { WallSegment } from './track/walls';
import { $, UI, wireRadioGroup } from './ui/ui';
import { RACE_CHECKPOINTS as CHECKPOINTS } from './sim/raceSim';
import { TRACK_RULES } from './shared/trackRules';
import { ITEM_RULES } from './sim/items';
import type { SteerMode } from './core/input';
import { CHALLENGE_LAPS, normalizeCode } from './shared/challengeRules';
import { ChallengeFlow } from './ui/challengeFlow';
import { SetupFlow } from './ui/setupFlow';
import { Garage } from './ui/garage';
import { CreatorFlow } from './ui/creatorFlow';
import { takeCreatorParam } from './services/creator';
import { LiveFlow, type LiveRaceStart } from './ui/liveFlow';
import { PoseBuffer } from './services/poseBuffer';
import {
  LIVE_LAPS, LIVE_PLAYERS, POSE_HZ, POSES_PER_FRAME, RECONNECT_GRACE_MS, RIVAL_DELAY_S, type LivePose,
} from './shared/liveProtocol';

const STEP = 1 / 60;
const TAG_POS = new Vector3();
const cssColor = (i: number) => `#${(KART_COLORS[i]?.body ?? 0xffffff).toString(16).padStart(6, '0')}`;
const MAX_STEPS = 5;

type Screen = 'title' | 'race' | 'finished';
/** Where a finished run's lap goes on the leaderboard. */
type BoardRun = Pick<ScoreSubmit, 'mode' | 'difficulty' | 'slot' | 'gridSize'>;
/**
 * challenge: a 1-lap time trial against the leader's ghost (ui/challengeFlow.ts);
 * creator: the same against the game's creator's best lap (ui/creatorFlow.ts)
 * practice: free laps while waiting in a live room, friends on the same map shown (no timing kept)
 */
export type GameMode = 'race' | 'timetrial' | 'challenge' | 'creator' | 'live' | 'practice';
const ONE_LAP: readonly GameMode[] = ['challenge', 'creator'];

const params = new URLSearchParams(location.search);
/** ?bot lets the autopilot race for the player (used by automated browser tests) */
const BOT = params.has('bot');
/** ?bot=0 drives without using boost boxes (a slower lap, for e2e) */
const BOT_ITEM_SKILL = params.get('bot') ? Number(params.get('bot')) : 1;

/** Takes the wheel of a live rival who drops out (ghostly: it can't touch you). */
const STAND_IN = rivalSpecs('hard', [0])[0]!.ai!;
/** steps between pose samples sent to a live rival */
const POSE_EVERY = Math.round(1 / STEP / POSE_HZ);
/** no input: a live race keeps going while the pause menu is open */
const IDLE_INPUT = { throttle: 0, brake: 0, steer: 0, drift: false, item: false };

/** Another phone's kart in a live race. */
interface LiveRival {
  seat: number;
  racer: Racer;
  name: string;
  buffer: PoseBuffer;
  /** Date.now() of the last pose from them */
  lastPoseAt: number;
  /** the AI took over their kart */
  ai: boolean;
  tag: HTMLElement;
  /** their race time once we know they finished (reported, or the AI's), for the finish alert */
  doneMs: number | null;
}

/** A live race in progress (GameMode 'live'). */
interface LiveRace {
  /** Date.now() at which the countdown starts, so every phone says GO together */
  countdownAt: number;
  started: boolean;
  rivals: LiveRival[];
  /** the AI took over someone (e2e checks it) */
  ai: boolean;
  outbox: LivePose[];
  /** steps simulated since the countdown started */
  ticks: number;
  steps: number;
  /** Date.now() we finished, to stop sending poses a little after */
  finishedAt: number | null;
}

/** Practice laps while waiting in a live room: friends on the same map drive as ghosts. */
interface Practice {
  map: string;
  /** one per other seat of the room, hidden while nobody there practises on this map */
  rivals: LiveRival[];
  outbox: LivePose[];
  steps: number;
}

/** practice poses carry the room's clock in seconds, wrapped to keep float32 precision (~0.5 ms) */
const PRACTICE_CLOCK_WRAP_MS = 4_096_000;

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
  private models: KartModel[] = [];
  private boxView: ItemBoxView | null = null;
  private views: KartState[] = [];
  /** your best lap (Time Trial), the challenge leader or the creator */
  private readonly ownGhost = new GhostRunner({ body: 0xffffff, accent: 0xbfe6ff });
  /** Time Trial: a leaderboard time's ghost, with its name over it */
  private readonly boardGhost = new GhostRunner({ body: 0xffd23f, accent: 0xfff1b0 }, $('#ghost-tag'));
  /** the board time whose ghost you race: the next rung above your PB, or one picked on the board */
  private rung: { trackId: string; id: number; name: string; totalMs: number; lap: GhostLap | null } | null = null;
  /** 'auto' = the next rung up; null = none; or the board id picked */
  private rungPick: 'auto' | number | null = 'auto';
  private boardEntries: ScoreEntry[] = [];
  private readonly sparks = new ParticleSystem(700, true);
  private readonly smoke = new ParticleSystem(400, false);
  private readonly skids = new SkidMarks(1200);
  private readonly input = new Input();
  private readonly sound = new Sound();
  private readonly ui = new UI();
  private readonly leaderboard = createLeaderboard();
  private readonly touch = isTouchDevice();
  private challenge!: ChallengeFlow;
  private creator!: CreatorFlow;
  private live!: LiveFlow;
  private setup!: SetupFlow;
  private garage!: Garage;
  private liveRace: LiveRace | null = null;
  private practice: Practice | null = null;
  /** after finishing a live race early: the seat whose kart the camera follows, null when not watching */
  private watching: number | null = null;

  private screen: Screen = 'title';
  private gameMode: GameMode = 'race';
  private paused = false;
  private settings: Settings;
  private pb!: PersonalBest;
  private ghostLap: GhostLap | null = null;
  private readonly recorder = new GhostRecorder();

  private accumulator = 0;
  private livePauseMenu = false;
  /** name tags over live rivals' karts, one per seat that may race against you */
  private readonly rivalTags = [...document.querySelectorAll<HTMLElement>('.rival-tag')];
  private lastFrame = 0;
  private time = 0;
  private wrongWay = 0;
  private itemHintShown = false;
  /** seconds the player has held a stored boost without firing one (for the TAP! bubble) */
  private boostIdle = 0;
  /** combo tips already shown this race (2 = "tap twice", 3 = "tap 3 times") */
  private comboTips = new Set<number>();
  private lastReadyToast = -99;
  private stripTimer = 0;
  private finishTimer = 0;
  private celebrate = 0;
  private resultsShown = false;
  /** a Grand Prix in progress: every track in order, points per race */
  private gp: GrandPrix | null = null;
  /** a Time Trial over every track in a row, one total */
  private series: TrialSeries | null = null;
  /** karts on the grid of the current live race (its replay is checked from there) */
  private liveGridSize = 2;
  private lastResult: { totalMs: number; lapTimes: number[]; replay?: Replay; board?: BoardRun } | null = null;
  /** input replay of the current time trial, sent with the score */
  private replay: ReplayRecorder | null = null;
  private frameTimes: number[] = [];
  private pixelRatio = 1;

  constructor(canvas: HTMLCanvasElement, private readonly tracks: TrackDef[]) {
    this.settings = loadSettings();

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

    this.loadTrack(this.currentTrackDef());
    this.bindUi();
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
    // 'dev' only if the generated rules are missing this track (a test catches that)
    const ruleset = TRACK_RULES[def.id]?.ruleset ?? 'dev';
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
    this.ghostLap = load<GhostLap | null>(`ghost:${def.id}:${ruleset}`, null);
    this.ui.setTitlePb(this.pb.totalMs);
    this.setupAttract();
  }

  /** The player's choice, or the system's "reduce motion" setting until they make one. */
  private get reducedMotion(): boolean {
    return this.settings.reduceMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** Reduced motion: no camera shake, a calmer field of view, no boost vignette or bouncy UI. */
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
    return { livery: this.settings.kartLivery, number: this.settings.kartNumber, plate: this.settings.kartPlate ? this.boardName() : null };
  }

  /** Colours for the player and their rivals: the player's pick, then the rest. */
  private colorOrder(): number[] {
    const mine = this.settings.kartColor;
    return [mine, ...KART_COLORS.map((_, i) => i).filter((i) => i !== mine)];
  }

  private newSim(specs: RacerSpec[], opts: { laps: number; countdown: number; rubberBand?: boolean; gridSize?: number }) {
    const w = this.world;
    this.sim = new RaceSim(w.path, w.walls, w.track.pads, specs, { checkpoints: CHECKPOINTS, ...opts });
    for (const m of this.models) {
      this.scene.remove(m.root);
      m.dispose();
    }
    this.models = specs.map((s) => {
      // the player's own kart wears their livery and number; rivals stay plain
      const mine = s.ai === null && !s.remote;
      const m = new KartModel(KART_COLORS[s.color] ?? KART_COLORS[0]!, false, mine ? this.kartLook() : null);
      this.scene.add(m.root);
      return m;
    });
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
    const rivals = rivalSpecs('hard', colors.slice(1));
    this.newSim(
      [{ name: 'You', color: colors[0]!, ai: ATTRACT_DRIVER }, ...rivals],
      { laps: 999, countdown: 0.01 },
    );
  }

  private bindUi() {
    const ui = this.ui;
    document.body.classList.toggle('is-touch', this.touch);
    this.input.attachTouch(ui.touch);
    this.input.onPause = () => {
      if (this.screen === 'race') this.setPaused(!this.paused);
    };
    this.input.onRestart = () => {
      // a challenge try can't be restarted halfway, only quit
      if (this.screen === 'race' && this.gameMode !== 'challenge' && this.gameMode !== 'live') this.restart();
    };
    this.input.onStartPress = () => {
      if (this.screen === 'race' && !this.paused && this.sim.player) {
        this.replay?.pressStart();
        this.sim.pressStart(this.sim.player);
      }
    };

    const on = (sel: string, fn: (el: HTMLElement) => void) =>
      document.querySelectorAll<HTMLElement>(sel).forEach((el) =>
        el.addEventListener('click', () => {
          this.sound.unlock();
          this.sound.click();
          fn(el);
        }),
      );

    // one kart editor: the setup screen's kart step and the Garage share it
    this.garage = new Garage(ui, {
      kartColor: () => this.settings.kartColor,
      kartLook: () => this.kartLook(),
      editorShown: () => this.syncPlateName(),
    });
    on('[data-action="garage"]', () => this.garage.open());
    on('#garage [data-action="close"]', () => this.garage.close());
    this.syncGarageButton();

    // the title's mode cards open the setup screen; Play starts the race
    this.setup = new SetupFlow(ui, this.garage, {
      tracks: this.tracks,
      currentTrackId: () => this.world.def.id,
      selectTrack: (id) => this.selectTrack(id),
      kind: (mode) => (mode === 'race' ? this.settings.raceKind : this.settings.trialKind),
      setKind: (mode, kind) => {
        if (mode === 'race') this.settings.raceKind = kind;
        else this.settings.trialKind = kind;
        saveSettings(this.settings);
      },
      showBoard: () => void this.showBoard(),
      start: (mode, kind) => {
        if (kind === 'all') {
          if (mode === 'race') this.startGrandPrix();
          else this.startSeries();
        } else this.startRace(mode);
      },
      click: () => {
        this.sound.unlock();
        this.sound.click();
      },
    });
    on('[data-action="quick"]', () => this.setup.open('race'));
    on('[data-action="timetrial"]', () => this.setup.open('timetrial'));
    on('#setup [data-action="go"]', () => this.setup.go());
    on('#setup [data-action="play"]', () => this.setup.play());
    on('#setup [data-action="close"]', () => this.setup.close());
    on('#setup [data-action="next"]', () => this.setup.next());
    on('#setup [data-action="back"]', () => this.setup.back());
    on('[data-action="code"]', () => {
      this.live.open();
      $('#live-code').focus();
    });
    on('[data-action="how"]', () => ui.overlay('how', true));
    on('#how [data-action="close"]', () => ui.overlay('how', false));
    on('[data-action="tt-challenge"]', () => void this.challengeFromTrial());
    on('[data-action="settings"]', () => {
      $<HTMLInputElement>('#settings-name').value = this.settings.name;
      ui.overlay('settings', true);
    });
    // results → Change name: Settings with the name box focused
    on('[data-action="rename"]', () => {
      $<HTMLInputElement>('#settings-name').value = this.settings.name;
      ui.overlay('settings', true);
      $<HTMLInputElement>('#settings-name').focus();
    });
    $('#settings-name').addEventListener('change', () => {
      const box = $<HTMLInputElement>('#settings-name');
      const name = cleanName(box.value);
      box.value = name;
      // an empty box keeps the old name: clearing it would hand the board back to "Racer 1234"
      if (!name || name === this.settings.name) {
        box.value = this.settings.name;
        return;
      }
      this.rename(name);
    });
    on('#settings [data-action="close"]', () => ui.overlay('settings', false));
    on('[data-action="resume"]', () => this.setPaused(false));
    on('[data-action="restart"]', () => this.restart());
    // practice laps end back in the room's lobby, not on the title
    on('[data-action="quit"]', () => (this.gameMode === 'practice' && this.screen === 'race' ? this.live.endPractice() : this.toTitle()));
    on('[data-action="again"]', () => {
      if (this.gameMode === 'challenge') this.challenge.raceAgain();
      else if (this.gameMode === 'live') this.live.rematch();
      else if (this.gp) {
        if (this.gp.next()) {
          this.selectTrack(this.gp.trackId);
          this.startRace('race');
        } else this.startGrandPrix();
      } else if (this.series) {
        if (this.series.next()) {
          this.selectTrack(this.series.trackId);
          this.startRace('timetrial');
        } else this.startSeries();
      } else this.startRace(this.gameMode);
    });
    on('[data-action="series-submit"]', () => void this.submitSeries());
    this.live = new LiveFlow(ui, {
      tracks: this.tracks,
      currentTrackId: () => this.world.def.id,
      selectTrack: (id) => this.selectTrack(id),
      name: () => this.settings.name,
      setName: (name) => {
        this.settings.name = name;
        saveSettings(this.settings);
      },
      kartColor: () => this.settings.kartColor,
      colorCss: (i) => cssColor(i),
      tryChallenge: (code) => this.challenge.find(code),
      startLive: (start) => this.startRace('live', start),
      roomChanged: () => this.liveRoomChanged(),
      rivalPoses: (p, seat, practice) => {
        const r = (practice ? this.practice : this.liveRace)?.rivals.find((x) => x.seat === seat);
        if (!r || !p.length) return;
        // the practice clock wrapped round: start the buffer over
        const newest = r.buffer.newest;
        if (practice && newest && p[0]!.t < newest.t - 100) r.buffer.clear();
        r.buffer.push(p);
        r.lastPoseAt = Date.now();
      },
      toast: (t) => ui.toast(t, 3500),
      idle: () => this.screen === 'title',
      toLobby: () => this.toTitle(true),
      startPractice: (map) => this.startPractice(map),
      practising: () => (this.practice && this.screen === 'race' ? this.practice.map : null),
    });
    on('[data-action="live-open"]', () => {
      this.challenge.close();
      if (this.live.inRoom) this.live.rematch(false);
      else this.live.open();
    });
    on('[data-action="live-create"]', () => this.live.create());
    on('[data-action="live-invite-creator"]', () => void this.live.inviteCreator());
    on('[data-action="live-lobby"]', () => this.live.rematch(false));
    on('[data-action="live-ready"]', () => this.live.toggleReady());
    on('[data-action="live-share"]', () => void this.live.share());
    on('[data-action="live-track"]', () => this.live.pickTrack(true));
    on('[data-action="live-track-done"]', () => this.live.pickTrack(false));
    on('[data-action="live-practice"]', () => this.live.choosePractice(true));
    on('[data-action="live-practice-back"]', () => this.live.choosePractice(false));
    on('[data-action="live-practice-end"]', () => this.live.endPractice());
    on('[data-action="spectate-prev"]', () => this.watchNext(-1));
    on('[data-action="spectate-next"]', () => this.watchNext(1));
    // while watching: ←/→ or a tap on the race switches kart
    window.addEventListener('keydown', (e) => {
      if (this.watching === null || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      if (e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      this.watchNext(e.key === 'ArrowLeft' ? -1 : 1);
    });
    $('#app').addEventListener('pointerdown', (e) => {
      if (this.watching !== null && !(e.target as Element).closest('.panel, button')) this.watchNext(1);
    });
    on('#live [data-action="close"]', () => this.live.leave());
    this.creator = new CreatorFlow(ui, {
      tracks: this.tracks,
      selectTrack: (id) => this.selectTrack(id),
      name: () => this.settings.name,
      toast: (t) => ui.toast(t, 3500),
      openChallenge: (view, note) => {
        this.toTitle();
        this.challenge.adopt(view, note);
      },
      // on top of the new challenge's lobby, which is there when they leave
      waitLive: (code, trackId, creatorName) => {
        this.live.waitForCreator(code, trackId, creatorName);
      },
    });
    this.challenge = new ChallengeFlow(ui, {
      tracks: this.tracks,
      currentTrackId: () => this.world.def.id,
      selectTrack: (id) => this.selectTrack(id),
      name: () => this.settings.name,
      setName: (name) => {
        this.settings.name = name;
        saveSettings(this.settings);
      },
      race: () => this.startRace('challenge'),
      raceCreator: () => this.startRace('creator'),
      toast: (t) => ui.toast(t, 3500),
      tryLive: (code, notFound) => this.live.openCode(code, notFound),
    });
    on('[data-action="challenge"]', () => {
      if (!this.live.inRoom) this.live.leave();
      this.challenge.open();
    });
    on('[data-action="ch-create"]', () => void this.challenge.create());
    on('[data-action="ch-race"]', () => this.challenge.race());
    on('[data-action="ch-share"]', () => void this.challenge.share());
    on('[data-action="ch-back"]', () => this.challenge.back());
    on('[data-action="cr-race"]', () => void this.challenge.raceCreator((id, status) => this.creator.load(id, status)));
    on('[data-action="cr-challenge"]', () => void this.creator.challenge());
    on('#challenge [data-action="close"]', () => this.challenge.close());
    on('[data-action="menu"]', () => this.toTitle());
    on('[data-action="fullscreen"]', () => toggleFullscreen());
    $('#pause-btn').addEventListener('click', () => this.setPaused(true));
    // Escape closes the info dialogs (in a race it pauses and resumes, see input.ts)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const top = ui.topDialog();
      if (top === 'setup') this.setup.back();
      else if (top === 'garage') this.garage.close();
      else if (top === 'how' || top === 'settings' || top === 'challenge') ui.overlay(top, false);
      else if (top === 'live' && !this.live.back()) this.live.leave();
    });
    document.querySelectorAll<HTMLElement>('[role="radiogroup"]').forEach(wireRadioGroup);

    // Installable app: Chrome/Android offer a prompt we can trigger from the menu.
    let installPrompt: (Event & { prompt(): Promise<unknown> }) | null = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installPrompt = e as typeof installPrompt;
      $('[data-action="install"]').classList.remove('hidden');
    });
    on('[data-action="install"]', (el) => {
      void installPrompt?.prompt();
      installPrompt = null;
      el.classList.add('hidden');
    });
    window.addEventListener('appinstalled', () => $('[data-action="install"]').classList.add('hidden'));

    // Sound: a quick mute everywhere, and a volume per group
    const groups = ['music', 'engine', 'effects'] as const;
    for (const g of groups) this.sound.setVolume(g, this.settings.volumes[g]);
    this.sound.muted = this.settings.muted;
    ui.setMuted(this.settings.muted);
    on('[data-action="mute"]', () => {
      this.settings.muted = !this.settings.muted;
      this.sound.muted = this.settings.muted;
      ui.setMuted(this.settings.muted);
      saveSettings(this.settings);
    });
    ui.buildSoundSettings(this.settings.volumes, (g, v) => {
      this.settings.volumes[g] = v;
      this.sound.setVolume(g, v);
      // moving a slider up is a clear sign they want sound
      if (v > 0 && this.settings.muted) {
        this.settings.muted = false;
        this.sound.muted = false;
        ui.setMuted(false);
      }
      saveSettings(this.settings);
    });
    this.sound.playMusic(true);

    // Touch steering style
    const applySteer = () => {
      this.input.configureTouch(this.settings.steerMode);
      ui.setSteerSettings(this.settings.steerMode);
    };
    applySteer();
    on('[data-steer-mode]', (el) => {
      this.settings.steerMode = el.dataset.steerMode as SteerMode;
      saveSettings(this.settings);
      applySteer();
    });

    // Full screen where the browser allows it (not iPhone Safari).
    const fsOk = fullscreenSupported();
    document.querySelectorAll<HTMLElement>('.fs-btn').forEach((b) => b.classList.toggle('hidden', !fsOk));
    const syncFs = () => document.body.classList.toggle('is-fullscreen', isFullscreen());
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);

    ui.setDifficulty(this.settings.difficulty);
    on('[data-difficulty]', (el) => {
      this.settings.difficulty = el.dataset.difficulty as Difficulty;
      ui.setDifficulty(this.settings.difficulty);
      saveSettings(this.settings);
    });

    const qualityLabel = () => `Quality: ${this.settings.quality}`;
    ui.setToggle('ghost', this.settings.ghost);
    ui.setToggle('quality', null, qualityLabel());
    this.applyMotion();
    on('[data-toggle="ghost"]', () => {
      this.settings.ghost = !this.settings.ghost;
      ui.setToggle('ghost', this.settings.ghost);
      saveSettings(this.settings);
    });
    on('[data-toggle="quality"]', () => {
      const order: Settings['quality'][] = ['auto', 'high', 'low'];
      this.settings.quality = order[(order.indexOf(this.settings.quality) + 1) % order.length]!;
      ui.setToggle('quality', null, qualityLabel());
      saveSettings(this.settings);
      this.applyQuality();
    });
    on('[data-toggle="motion"]', () => {
      this.settings.reduceMotion = !this.reducedMotion;
      saveSettings(this.settings);
      this.applyMotion();
    });
    // follow the system setting live, until the player picks one in the menu
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => this.applyMotion());

    ui.buildKartPicker(this.settings.kartColor, (i) => {
      this.sound.unlock();
      this.sound.click();
      this.settings.kartColor = i;
      saveSettings(this.settings);
      this.garage.refresh();
      this.syncGarageButton();
      // rivals in an online room see the new colour from the next race
      this.live.setColor(i);
      if (this.screen === 'title') this.setupAttract();
    });
    const liveries = $('.livery-picker');
    const syncLivery = () =>
      liveries.querySelectorAll<HTMLElement>('[data-livery]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.livery === this.settings.kartLivery)));
    syncLivery();
    liveries.querySelectorAll<HTMLElement>('[data-livery]').forEach((b) =>
      b.addEventListener('click', () => {
        this.sound.unlock();
        this.sound.click();
        this.settings.kartLivery = b.dataset.livery as Livery;
        saveSettings(this.settings);
        syncLivery();
        this.garage.refresh();
      }),
    );
    const numberBox = $<HTMLInputElement>('#kart-number');
    numberBox.value = this.settings.kartNumber === null ? '' : String(this.settings.kartNumber);
    numberBox.addEventListener('input', () => {
      numberBox.value = numberBox.value.replace(/\D/g, '').slice(0, 2);
      const n = parseInt(numberBox.value, 10);
      this.settings.kartNumber = n >= 1 && n <= 99 ? n : null;
      saveSettings(this.settings);
      this.garage.refresh();
    });

    const plateBtn = $('[data-toggle="plate"]');
    plateBtn.setAttribute('aria-pressed', String(this.settings.kartPlate));
    plateBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.click();
      this.settings.kartPlate = !this.settings.kartPlate;
      saveSettings(this.settings);
      plateBtn.setAttribute('aria-pressed', String(this.settings.kartPlate));
      this.syncPlateName();
      this.garage.refresh();
      if (this.screen === 'title') this.setupAttract();
      // unnamed: the plate would read "Racer 1234", so offer the name box straight away
      if (this.settings.kartPlate && !this.settings.name) $('#plate-name').focus();
    });
    // the plate's name box is the board name, same as Settings
    const plateName = $<HTMLInputElement>('#plate-name');
    plateName.addEventListener('change', () => {
      const name = cleanName(plateName.value);
      if (!name || name === this.settings.name) {
        plateName.value = this.settings.name;
        return;
      }
      this.rename(name);
      this.syncPlateName();
      this.garage.refresh();
      if (this.screen === 'title') this.setupAttract();
    });
    plateName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') plateName.blur();
    });

    $('#submit-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submitScore();
    });

    const link = document.querySelector<HTMLAnchorElement>('#source-link');
    if (link) link.href = 'https://github.com/Bilalm354/kart-racer-3';
  }

  /** The title's Garage button wears your kart's colour. */
  private syncGarageButton() {
    document.querySelectorAll<HTMLElement>('.garage-btn').forEach((b) => b.style.setProperty('--kart', cssColor(this.settings.kartColor)));
  }

  /** Switch track from the title screen. */
  selectTrack(id: string) {
    if (id === this.world.def.id) return;
    this.settings.trackId = id;
    saveSettings(this.settings);
    this.rung = null;
    this.rungPick = 'auto';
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
    // a live race invite: ?r=KQXT
    const room = normalizeCode(params.get('r'));
    if (room) {
      params.delete('r');
      const q = params.toString();
      history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
      this.live.openCode(room);
    }
  }

  /** A new Grand Prix from the first track. */
  private startGrandPrix() {
    this.gp = new GrandPrix(this.tracks.map((t) => t.id));
    this.selectTrack(this.gp.trackId);
    this.startRace('race');
  }

  /** Time Trial All tracks from the first track. */
  private startSeries() {
    this.series = new TrialSeries(this.tracks.map((t) => t.id));
    this.selectTrack(this.series.trackId);
    this.startRace('timetrial');
  }

  /** Restart (R, or the pause menu): an All tracks run starts over from its first track. */
  private restart() {
    if (this.series && this.gameMode === 'timetrial') this.startSeries();
    else this.startRace(this.gameMode);
  }

  /** To the title screen; `keepRoom`: back to a live room's lobby (it opens on top), not out of it. */
  private toTitle(keepRoom = false) {
    this.gp = null;
    this.series = null;
    this.screen = 'title';
    this.paused = false;
    window.clearTimeout(this.finishTimer);
    if (this.garage.isOpen) this.garage.close();
    this.ui.show('title');
    $('#title .start-here').classList.toggle('hidden', this.settings.played);
    this.ui.setRacing(false, this.touch);
    this.ui.showHint(false);
    this.ui.startHint(null);
    this.ui.startCue(false);
    this.ui.warn(null);
    this.ui.boostVignette(false);
    this.ui.setTitlePb(this.pb.totalMs);
    this.ownGhost.model.setVisible(false);
    this.boardGhost.model.setVisible(false);
    this.boardGhost.placeTag(null, this.chase.camera, { x: 0, z: 0 });
    this.chase.orbit = 0.35;
    this.input.clear();
    this.celebrate = 0;
    document.body.classList.remove('winner');
    if (this.live.inRoom && !keepRoom) this.live.leave();
    this.liveRace = null;
    this.livePauseMenu = false;
    this.endPracticeState();
    this.stopWatching();
    // back from practice on another map: the room's track behind the lobby
    if (this.world.def.id !== this.currentTrackDef().id) this.loadTrack(this.currentTrackDef());
    else this.setupAttract();
  }

  /** Lobby → Practice: free laps on a map (the Paddock or a track), friends on the same map shown. */
  private startPractice(map: string) {
    const def = map === PADDOCK.id ? PADDOCK : this.tracks.find((t) => t.id === map);
    if (!def) return;
    // not selectTrack: practice doesn't change the saved track
    if (this.world.def.id !== def.id) this.loadTrack(def);
    this.startRace('practice');
  }

  private endPracticeState() {
    this.practice = null;
    document.body.classList.remove('practising', 'no-timing');
  }

  private startRace(mode: GameMode, liveStart?: LiveRaceStart) {
    // don't leave focus on a menu button that is about to hide
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.sound.unlock();
    if (!this.settings.played) {
      this.settings.played = true;
      saveSettings(this.settings);
    }
    this.gameMode = mode;
    this.screen = 'race';
    this.paused = false;
    this.resultsShown = false;
    this.endPracticeState();
    this.stopWatching();
    this.celebrate = 0;
    window.clearTimeout(this.finishTimer);
    const colors = this.colorOrder();
    const you: RacerSpec = { name: this.settings.name || 'You', color: colors[0]!, ai: null };
    const difficulty = this.settings.difficulty;
    let specs = mode === 'race' ? [you, ...rivalSpecs(difficulty, colors.slice(1))] : [you];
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
    }
    // practice: a kart for every other seat of the room, shown while they practise on this map
    const practiceSeats = mode === 'practice' ? this.live.otherSeats() : [];
    if (mode === 'practice') {
      you.gridSlot = 0;
      specs = [you, ...practiceSeats.map((seat, i): RacerSpec => {
        const c = this.live.slotOf(seat)?.color;
        return { name: this.live.slotOf(seat)?.name ?? '', color: c != null && KART_COLORS[c] ? c : colors[1 + i]!, ai: null, remote: true, gridSlot: 1 + i };
      })];
    }
    const practice = mode === 'practice';
    const laps = liveStart ? LIVE_LAPS : practice ? 999 : ONE_LAP.includes(mode) ? CHALLENGE_LAPS : this.world.def.laps;
    this.newSim(specs, {
      laps,
      countdown: practice ? 0.01 : RACE_COUNTDOWN_S,
      rubberBand: mode === 'race' && difficulty === 'easy',
      gridSize: liveStart?.gridSize ?? (practice ? LIVE_PLAYERS : undefined),
    });
    this.practice = practice
      ? {
          map: this.world.def.id,
          rivals: practiceSeats.map((seat, i) => ({
            seat,
            racer: this.sim.racers[1 + i]!,
            name: this.live.slotOf(seat)?.name ?? '',
            buffer: new PoseBuffer(),
            lastPoseAt: 0,
            ai: false,
            tag: this.rivalTags[i]!,
            doneMs: null,
          })),
          outbox: [],
          steps: 0,
        }
      : null;
    for (const r of this.practice?.rivals ?? []) this.models[r.racer.index]!.setVisible(false);
    document.body.classList.toggle('practising', practice);
    document.body.classList.toggle('no-timing', practice && this.world.def.id === PADDOCK.id);
    this.liveGridSize = liveStart?.gridSize ?? 2;
    this.livePauseMenu = false;
    this.liveRace = liveStart
      ? {
          countdownAt: liveStart.countdownAt,
          started: false,
          rivals: liveStart.rivals.map((r, i) => ({
            seat: r.seat,
            racer: this.sim.racers[1 + i]!,
            name: r.name,
            buffer: new PoseBuffer(),
            lastPoseAt: liveStart.countdownAt + RACE_COUNTDOWN_S * 1000,
            ai: false,
            tag: this.rivalTags[i]!,
            doneMs: null,
          })),
          ai: false,
          outbox: [],
          ticks: 0,
          steps: 0,
          finishedAt: null,
        }
      : null;
    $('#results-gp').classList.add('hidden');
    $('#finish-gap').classList.add('hidden');
    if (this.gp && mode !== 'race') this.gp = null;
    if (this.series && mode !== 'timetrial') this.series = null;
    if (this.series) this.ui.toast(`All tracks · ${this.series.index + 1}/${this.series.trackIds.length} · ${this.world.def.name}`, 2600);
    if (this.gp) this.ui.toast(`Grand Prix · Race ${this.gp.index + 1}/${this.gp.trackIds.length} · ${this.world.def.name}`, 2600);
    this.recorder.reset();
    // every mode records (a race's best lap can go on the leaderboard too), except practice
    this.replay = practice ? null : new ReplayRecorder(this.world.def.id, this.world.ruleset);
    $('#pause [data-action="restart"]').classList.toggle('hidden', mode === 'challenge' || mode === 'live');
    this.wrongWay = 0;
    this.chase.orbit = 0;
    this.chase.snap();
    this.input.clear();
    if (this.garage.isOpen) this.garage.close();
    this.ui.show('none');
    this.ui.setRacing(true, this.touch);
    this.ui.setHudMode(mode === 'race' || mode === 'live', specs.length, ONE_LAP.includes(mode) ? 'To beat' : 'Best lap');
    this.ui.resetPlace();
    this.ui.boostVignette(false);
    this.ui.warn(null);
    this.ui.startHint(practice ? null : this.touch ? 'Tap BOOST right on GO! for a rocket start' : 'Press Shift right on GO! for a rocket start');
    this.ui.startCue(!practice);
    this.ui.showHint(!this.input.touchActive);
    this.ui.compactHint(false);
    this.ui.setupStrip(this.sim.racers.map((r) => ({ color: r.spec.color, you: r === this.sim.player })), laps);
    this.stripTimer = 0;
    this.boostIdle = 0;
    this.comboTips.clear();
    this.lastReadyToast = -99;
    document.body.classList.remove('winner');
  }

  private setPaused(p: boolean) {
    if (this.screen !== 'race') return;
    // a live race can't stop for one player: the menu opens, the kart coasts
    this.paused = p && this.gameMode !== 'live';
    this.livePauseMenu = p && this.gameMode === 'live';
    if (p) $('#pause-info').textContent = this.pauseInfo();
    this.ui.overlay('pause', p);
    this.input.clear();
    this.lastFrame = performance.now();
  }

  /** "Meadow Loop · Lap 2/3 · 2nd of 4" for the pause menu. */
  private pauseInfo(): string {
    if (this.gameMode === 'practice') return `Practice · ${this.world.def.name}`;
    const parts = [this.world.def.name];
    const race = this.race;
    if (race) parts.push(`Lap ${Math.min(race.lap, race.config.laps)}/${race.config.laps}`);
    const n = this.racers.length;
    if (n > 1) parts.push(`${UI.ordinal(this.liveRace ? this.livePlace() : this.player.place)} of ${n}`);
    return parts.join(' · ');
  }

  /** Time Trial setup: the selected track's top 10. */
  private async showBoard() {
    if (this.setup.mode === 'timetrial' && this.setup.kind === 'all') {
      await this.showSeriesBoard();
      return;
    }
    // only Time Trial shows a board before the race
    if (this.setup.mode === 'race') return;
    const id = this.world.def.id;
    const board = this.setup.board;
    this.ui.setTitlePb(this.pb.totalMs);
    $('#lb-ghost-note').textContent = '';
    $('#lb-source').textContent = '';
    $('#lb-list').innerHTML = '<li class="empty">Loading…</li>';
    // a Time Trial always works out its ghost rung, whichever board is showing
    const [ttEntries, lapEntries] = await Promise.all([
      this.leaderboard.top(id, this.world.ruleset, 10),
      board === 'laps' ? this.leaderboard.top(id, this.world.ruleset, 10, 'laps') : Promise.resolve([]),
    ]);
    // the player may have picked another track, mode or board while this loaded
    if (id !== this.world.def.id || this.setup.kind === 'all' || board !== this.setup.board || this.setup.mode !== 'timetrial') return;
    $('#lb-source').textContent = this.leaderboard.label;
    this.boardEntries = ttEntries;
    const raceable = ttEntries.filter((e) => e.id !== undefined);
    let pick: ScoreEntry | undefined;
    if (this.rungPick === 'auto') {
      // the next rung: the slowest time that still beats yours (no PB yet: the last on the board)
      const pb = this.pb.totalMs;
      pick = raceable.filter((e) => pb === null || e.totalMs < pb).pop();
    } else if (this.rungPick !== null) {
      pick = [...raceable, ...this.savedEntries()].find((e) => e.id === this.rungPick);
    }
    this.setRung(pick ?? null);
    if (board === 'laps') this.ui.renderLeaderboard('#lb-list', lapEntries, undefined, undefined, 'laps');
    else this.renderBoard();
  }


  /** Time Trial setup, All tracks: the totals board and your best total. */
  private async showSeriesBoard() {
    const ruleset = allTracksRuleset();
    this.ui.setTitlePb(loadPersonalBest(ALL_TRACKS, ruleset).totalMs);
    $('#lb-source').textContent = '';
    $('#lb-ghost-note').textContent = '';
    $('#lb-saved-wrap').classList.add('hidden');
    $('#lb-list').innerHTML = '<li class="empty">Loading…</li>';
    const entries = await this.leaderboard.top(ALL_TRACKS, ruleset, 10);
    if (this.setup.kind !== 'all') return;
    $('#lb-source').textContent = `All tracks · ${this.leaderboard.label}`;
    this.ui.renderLeaderboard('#lb-list', entries);
  }

  /** Which board entry the race being finished would make (null: challenges and the creator's runs). */
  private boardRun(): BoardRun | null {
    if (this.gameMode === 'timetrial') return { mode: 'tt' };
    if (this.gameMode === 'race') return { mode: 'bots', difficulty: this.settings.difficulty };
    if (this.gameMode === 'live') return { mode: 'online', slot: this.player.spec.gridSlot ?? 0, gridSize: this.liveGridSize };
    return null;
  }

  /** A new board name, from Settings or the plate's name box. Never reposts: the next better time goes up under it. */
  private rename(name: string) {
    this.settings.name = name;
    saveSettings(this.settings);
    $<HTMLInputElement>('#settings-name').value = name;
    if (this.screen === 'finished' && !$('#board-rename').classList.contains('hidden')) {
      this.ui.setBoardStatus(`Your next better lap posts as ${name}.`);
    }
  }

  /** Name plate on: show the name box under it, with a nudge while the player is still "Racer 1234". */
  private syncPlateName() {
    const on = this.settings.kartPlate;
    const box = $<HTMLInputElement>('#plate-name');
    $('.plate-name').classList.toggle('hidden', !on);
    const hint = $('#plate-hint');
    hint.classList.toggle('hidden', !on || !!this.settings.name);
    if (!on) return;
    if (document.activeElement !== box) box.value = this.settings.name;
    box.placeholder = this.boardName();
    hint.textContent = `Your plate says ${this.boardName()}. Pick a name: it's your board name too.`;
  }

  /**
   * The name laps are posted under: the one the player typed, else a made-up
   * "Racer 1234" kept on this device, so a first race still makes the board.
   */
  private boardName(): string {
    if (this.settings.name) return this.settings.name;
    let auto = load<string>('autoName', '');
    if (!auto) {
      auto = `Racer ${1000 + Math.floor(Math.random() * 9000)}`;
      save('autoName', auto);
    }
    return auto;
  }

  /**
   * Results: every finished race posts by itself when it beats what this
   * name already has on the track: a better best lap (the Best laps board),
   * or a better total in a Time Trial (its own board). The ?bot autopilot
   * waits for the button, so it never fills the real boards. The name box renames.
   */
  private offerBoard() {
    const run = this.lastResult;
    if (!run?.board) return;
    const name = this.boardName();
    // the name box only while the player is still "Racer 1234"; a named player renames in Settings
    const named = !BOT && !!this.settings.name;
    this.ui.offerBoard(named ? null : this.settings.name, BOT ? 'Submit time' : 'Put my name on it');
    const posted = this.posted();
    const lap = Math.min(...run.lapTimes);
    const tt = run.board.mode === 'tt';
    // a rename doesn't repost: the new name goes up with the next better time
    const better = !posted || lap < posted.lapMs || (tt && (posted.totalMs === null || run.totalMs < posted.totalMs));
    if (!BOT && better) {
      void this.postLap(name);
      return;
    }
    if (!BOT && posted) {
      this.ui.setBoardStatus(tt && posted.totalMs !== null
        ? `Your best here: ${formatTime(posted.totalMs)}, best lap ${formatTime(posted.lapMs)}. Beat either to post again.`
        : `Your best lap here is ${formatTime(posted.lapMs)}. Beat it to post a new one.`);
    }
    void this.showResultsBoard(run, posted);
  }

  /** What this device last posted on this track and ruleset. */
  private posted(): { name: string; lapMs: number; totalMs: number | null } | null {
    const p = load<{ name: string; lapMs: number; totalMs?: number | null } | null>(`posted:${this.world.def.id}:${this.world.ruleset}`, null);
    return p && { name: p.name, lapMs: p.lapMs, totalMs: p.totalMs ?? null };
  }

  /** Under the results: the Time Trial board after a Time Trial, the Best laps board after anything else. */
  private async showResultsBoard(run: NonNullable<Game['lastResult']>, mine: { name: string; lapMs: number; totalMs: number | null } | null): Promise<ScoreEntry[] | null> {
    const board: BoardKind = run.board?.mode === 'tt' ? 'tt' : 'laps';
    const top = await this.leaderboard.top(this.world.def.id, this.world.ruleset, 8, board);
    if (this.lastResult !== run) return null;
    const ms = board === 'tt' ? mine?.totalMs : mine?.lapMs;
    this.ui.renderLeaderboard('#results-lb', top, mine && ms != null ? { name: mine.name, ms } : undefined, undefined, board);
    return top;
  }

  /** After each track of an All tracks run: every track's time so far, the total, and what's next. */
  private showSeriesResults(lapTimes: number[], replay: Replay | undefined) {
    const series = this.series;
    if (!series) return;
    series.record({ trackId: this.world.def.id, lapTimes, replay });
    const ruleset = allTracksRuleset();
    const pb = loadPersonalBest(ALL_TRACKS, ruleset);
    let newPb = false;
    if (series.done && (pb.totalMs === null || series.totalMs < pb.totalMs)) {
      newPb = true;
      savePersonalBest(ALL_TRACKS, ruleset, { totalMs: series.totalMs, bestLapMs: null });
    }
    const n = series.trackIds.length;
    this.ui.showSeries({
      title: series.done ? (newPb ? 'All tracks: new best total!' : 'All tracks: done') : `All tracks · ${series.runs.length} of ${n}`,
      rows: series.trackIds.map((id, i) => ({
        name: this.tracks.find((t) => t.id === id)?.name ?? id,
        ms: series.runs[i]?.totalMs ?? null,
        current: i === series.index,
      })),
      totalMs: series.totalMs,
      canSubmit: series.done && series.runs.every((r) => r.replay !== undefined),
    });
    this.ui.resultButtons(series.done ? 'New run' : 'Next track', false);
    // the total posts by itself when it beats what this name has (the button stays, to post under another name)
    if (series.done && !BOT && series.runs.every((r) => r.replay !== undefined)) {
      const posted = load<{ name: string; totalMs: number } | null>(`posted:${ALL_TRACKS}:${ruleset}`, null);
      const name = this.boardName();
      if (!posted || series.totalMs < posted.totalMs) void this.submitSeries(name);
      else $('#series-status').textContent = `Your best total is ${formatTime(posted.totalMs)}.`;
    }
  }

  /** The finished All tracks run to its own board: `auto` under the board name, else the name typed. */
  private async submitSeries(auto?: string) {
    const series = this.series;
    if (!series?.done) return;
    const input = $<HTMLInputElement>('#name-input');
    const name = auto ?? (cleanName(input.value) || cleanName(this.settings.name));
    if (!name) {
      $('#series-status').textContent = 'Type your name in the box above first';
      input.focus();
      return;
    }
    if (!auto) {
      this.settings.name = name;
      saveSettings(this.settings);
    }
    $('#series-status').textContent = 'Saving…';
    const totals = series.runs.map((r) => r.totalMs);
    const entry: ScoreSubmit = {
      mode: 'tt',
      ruleset: allTracksRuleset(),
      name,
      totalMs: series.totalMs,
      bestLapMs: Math.min(...totals),
      lapTimes: totals,
      runs: series.runs.map((r) => ({ trackId: r.trackId, lapTimes: r.lapTimes, replay: r.replay })),
    };
    try {
      await this.leaderboard.submit(ALL_TRACKS, entry);
      const key = `posted:${ALL_TRACKS}:${entry.ruleset}`;
      const prev = load<{ name: string; totalMs: number } | null>(key, null);
      if (!prev || entry.totalMs < prev.totalMs) save(key, { name, totalMs: entry.totalMs });
      const where = this.leaderboard.kind === 'local' ? 'Total saved on this device' : 'Total saved to the global All tracks board';
      $('#series-status').textContent = `${where} as ${name}.`;
      if (!auto || this.settings.name) $('#series-submit').classList.add('hidden');
    } catch (e) {
      $('#series-status').textContent = e instanceof ScoreRejected ? e.message : 'Could not save that total';
    }
  }

  /** The setup screen's board, with a Ghost button on every time that has one. */
  private renderBoard() {
    const rung = this.rung;
    this.ui.renderLeaderboard('#lb-list', this.boardEntries, undefined, {
      picked: rung?.id ?? null,
      onPick: (e) => {
        this.sound.click();
        const off = this.rung?.id === e.id;
        this.rungPick = off ? null : e.id!;
        this.setRung(off ? null : e);
        this.renderBoard();
      },
    });
    // friends' best laps from online races, kept on this device (ids below 0)
    const saved = this.savedEntries();
    $('#lb-saved-wrap').classList.toggle('hidden', !saved.length);
    if (saved.length) {
      this.ui.renderLeaderboard('#lb-saved', saved, undefined, {
        picked: rung?.id ?? null,
        onPick: (e) => {
          this.sound.click();
          const off = this.rung?.id === e.id;
          this.rungPick = off ? null : e.id!;
          this.setRung(off ? null : e);
          this.renderBoard();
        },
      });
    }
    const raceable = this.boardEntries.some((e) => e.id !== undefined) || saved.length > 0;
    $('#lb-ghost-note').textContent = rung
      ? `Racing ${rung.name}'s ghost${this.rungPick === 'auto' ? ', the next time above yours' : ''}. Tap Ghost to change.`
      : raceable ? 'Tap Ghost on a time to race it.' : '';
  }

  /** This track's saved ghosts as board rows: best lap, ids -1, -2, ... */
  private savedEntries(): ScoreEntry[] {
    return loadSavedGhosts(this.world.def.id, this.world.ruleset).map((g, i) => ({
      id: -1 - i, name: g.name, totalMs: g.lap.lapMs, bestLapMs: g.lap.lapMs, createdAt: new Date(g.at).toISOString(),
    }));
  }

  private setRung(e: ScoreEntry | null) {
    const trackId = this.world.def.id;
    if (!e || e.id === undefined) {
      this.rung = null;
      return;
    }
    if (this.rung?.id === e.id && this.rung.trackId === trackId) return;
    if (e.id < 0) {
      // a saved ghost: already here; its time is a lap, so no "you beat" on the total
      const g = loadSavedGhosts(trackId, this.world.ruleset)[-1 - e.id];
      this.rung = g ? { trackId, id: e.id, name: e.name, totalMs: 0, lap: g.lap } : null;
      return;
    }
    const rung = { trackId, id: e.id, name: e.name, totalMs: e.totalMs, lap: null as GhostLap | null };
    this.rung = rung;
    // it may land after GO: the ghost joins as soon as it's here
    void this.leaderboard.ghost(trackId, this.world.ruleset, e.id).then((lap) => {
      rung.lap = lap;
    });
  }

  /** Time Trial results → Challenge a friend, with the run's first lap. */
  private async challengeFromTrial() {
    const run = this.lastResult;
    if (!run) return;
    const input = $<HTMLInputElement>('#name-input');
    const name = cleanName(input.value) || cleanName(this.settings.name);
    if (!name) {
      $('#submit-status').textContent = 'Type your name first, then tap Challenge a friend';
      input.focus();
      return;
    }
    this.settings.name = name;
    saveSettings(this.settings);
    $('#submit-status').textContent = 'Creating your challenge…';
    const stillShowing = () => this.lastResult === run && this.screen === 'finished';
    const err = await this.challenge.fromTimeTrial(this.world.def.id, run.lapTimes[0]!, run.replay, name, () => {
      if (stillShowing()) this.toTitle();
    });
    if (err && stillShowing()) $('#submit-status').textContent = err;
  }

  /** Results' name box: post this run's lap under the typed name (and keep it). */
  private async submitScore() {
    const input = $<HTMLInputElement>('#name-input');
    const name = cleanName(input.value);
    if (!name) {
      this.ui.setBoardStatus('Type a name first');
      input.focus();
      return;
    }
    this.settings.name = name;
    saveSettings(this.settings);
    // named now: the box gives way to the Change name link
    if (!BOT) {
      $('#submit-form').classList.add('hidden');
      $('#board-rename').classList.remove('hidden');
    }
    await this.postLap(name);
  }

  private async postLap(name: string) {
    const run = this.lastResult;
    if (!run?.board) return;
    this.ui.setBoardStatus('Saving…');
    const id = this.world.def.id;
    const ruleset = this.world.ruleset;
    const entry: ScoreSubmit = {
      ...run.board,
      ruleset,
      name,
      totalMs: run.totalMs,
      bestLapMs: Math.min(...run.lapTimes),
      lapTimes: run.lapTimes,
      replay: run.replay,
    };
    const tt = run.board.mode === 'tt';
    const prev = this.posted();
    const same = prev?.name === name ? prev : null;
    let mine: typeof prev;
    let status: string;
    try {
      await this.leaderboard.submit(id, entry);
      mine = {
        name,
        lapMs: Math.min(entry.bestLapMs, same?.lapMs ?? Infinity),
        totalMs: tt ? Math.min(entry.totalMs, same?.totalMs ?? Infinity) : (same?.totalMs ?? null),
      };
      save(`posted:${id}:${ruleset}`, mine);
      status = this.postedStatus(tt, entry, mine);
    } catch (e) {
      status = e instanceof ScoreRejected ? e.message : 'Could not save that lap';
      mine = same;
    }
    this.ui.setBoardStatus(status);
    if (this.lastResult !== run) return;
    const top = await this.showResultsBoard(run, mine);
    // the board may already hold a better time under this name (another device, an older post)
    const row = top?.find((e) => e.name === name);
    if (row && this.lastResult === run && mine?.name === name) {
      const boardMs = tt ? row.totalMs : row.bestLapMs;
      const ms = tt ? entry.totalMs : entry.bestLapMs;
      if (boardMs < ms) this.ui.setBoardStatus(`${tt ? 'Your best here' : 'Your best lap here'} stays ${formatTime(boardMs)} (${name}).`);
    }
  }

  /** What a successful post says: "Saved" only when the time is this name's new best. */
  private postedStatus(tt: boolean, entry: ScoreSubmit, mine: { name: string; lapMs: number; totalMs: number | null }): string {
    const where = this.leaderboard.kind === 'local' ? 'Saved on this device' : 'Saved to the global leaderboard';
    if (tt && mine.totalMs !== null && entry.totalMs <= mine.totalMs) return `${where} as ${mine.name}: ${formatTime(entry.totalMs)}.`;
    if (entry.bestLapMs <= mine.lapMs) return `${where} as ${mine.name}: best lap ${formatTime(entry.bestLapMs)}.`;
    return `Your best lap here stays ${formatTime(mine.lapMs)} (${mine.name}).`;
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
    const lr = this.liveRace;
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
    const playerInput = !driving
      ? null
      : this.livePauseMenu
        ? IDLE_INPUT
        : quantizeInput(BOT ? this.sim.driveLike(p0, { itemSkill: BOT_ITEM_SKILL }) : this.input.read());
    if (this.liveRace) this.feedRival(this.liveRace);
    if (this.practice) this.feedPractice(this.practice);
    const events = this.sim.step(dt, playerInput);
    if (this.liveRace) {
      this.sendPose(this.liveRace);
      this.updateFinishGap(this.liveRace);
      this.updateWatching();
    }
    if (this.practice) this.sendPracticePose(this.practice);
    if (recording) this.replay!.record(this.player.lastInput);
    if (this.screen !== 'title') {
      for (const e of events) this.onSimEvent(e);
      const p = this.player;
      if (this.gameMode === 'timetrial' && p.race.phase === 'racing') {
        const k = p.kart;
        this.recorder.record(p.race.currentLapTime, { x: k.x, y: k.y, z: k.z, yaw: k.yaw, drift: k.driftDir });
      }
      if (this.screen === 'race' && p.race.phase === 'racing') this.checkWrongWay(dt);
      // keep the results list fresh as rivals cross the line
      if (this.resultsShown && this.gameMode === 'race' && events.some((e) => e.kind === 'race' && e.e.type === 'finish')) {
        this.showRaceResults();
      }
      if (this.resultsShown && this.liveRace?.ai && events.some((e) => e.kind === 'race' && e.e.type === 'finish')) {
        this.showLiveResults();
      }
    }
    this.time += dt;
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
        if (ev.e === 'pickup' && ev.box !== undefined) this.boxBurst(ev.box);
        if (mine && this.screen === 'race' && ev.e === 'pickup') {
          this.sound.pickup();
          this.boostPrompt(this.sim.player!.items);
        }
        if (mine && this.screen === 'race' && ev.e === 'use') {
          this.boostIdle = 0;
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
    }
  }

  /** Words on screen when a box is picked up: how to fire it, and how to combo. */
  private boostPrompt(items: number) {
    const touch = this.input.touchActive;
    const now = this.sim.time;
    if (items >= 2 && !this.comboTips.has(items)) {
      this.comboTips.add(items);
      this.ui.toast(items === 2 ? `2 boosts! ${touch ? 'Tap' : 'Press'} twice fast for X2` : `3 boosts! ${touch ? 'Tap' : 'Press'} 3 times fast for X3`, 2200);
    } else if (items === 1 && (!this.itemHintShown || now - this.lastReadyToast > 12)) {
      this.itemHintShown = true;
      this.ui.toast(touch ? 'Boost ready! Tap BOOST' : 'Boost ready! Press Shift', 1800);
    } else return;
    this.lastReadyToast = now;
  }

  private onStart(r: StartResult) {
    this.ui.startHint(null);
    this.ui.startCue(false);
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

  private onRaceEvent(e: RaceEvent) {
    const race = this.player.race;
    const tt = this.gameMode === 'timetrial';
    const solo = this.gameMode !== 'race' && this.gameMode !== 'live';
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
        this.ui.compactHint(true);
        if (this.gameMode === 'practice') {
          // the Paddock keeps no time; on a track the lap time shows, kept nowhere
          if (this.world.def.id !== PADDOCK.id) this.ui.toast(`Lap ${formatTime(e.lapMs)}`, 1600);
          break;
        }
        let isPbLap = false;
        if (tt) {
          isPbLap = this.pb.bestLapMs === null || e.lapMs < this.pb.bestLapMs;
          if (isPbLap) {
            this.pb.bestLapMs = e.lapMs;
            savePersonalBest(this.world.def.id, this.world.ruleset, this.pb);
          }
          if (!this.ghostLap || e.lapMs < this.ghostLap.lapMs) {
            this.ghostLap = this.recorder.finish(e.lapMs);
            save(`ghost:${this.world.def.id}:${this.world.ruleset}`, this.ghostLap);
          }
          this.recorder.reset();
        }
        if (race.phase !== 'finished') {
          const next = race.lap;
          this.ui.callout(next === race.config.laps ? 'FINAL LAP' : `LAP ${next}`, 'small', 1100);
          if (isPbLap) this.ui.toast('New best lap!');
        }
        break;
      }
      case 'finish': {
        this.sound.finish();
        this.screen = 'finished';
        this.lastResult = { totalMs: e.totalMs, lapTimes: e.lapTimes, replay: this.replay?.finish(), board: this.boardRun() ?? undefined };
        this.replay = null;
        if (this.liveRace) {
          this.liveRace.finishedAt = Date.now();
          this.live.finished(e.totalMs, e.lapTimes, this.lastResult.replay);
          this.recordHeadToHead(this.liveRace, e.totalMs);
        }
        const place = this.liveRace ? this.livePlace() : this.player.place;
        this.ui.callout(solo ? 'FINISH!' : place === 1 ? 'YOU WIN!' : `${UI.ordinal(place)}!`, 'big', 1600);
        if (!solo && place <= 3) this.celebrate = place === 1 ? 3 : 1.5;
        let newPb = false;
        if (tt) {
          newPb = this.pb.totalMs === null || e.totalMs < this.pb.totalMs;
          if (newPb) {
            this.pb.totalMs = e.totalMs;
            savePersonalBest(this.world.def.id, this.world.ruleset, this.pb);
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
          // the owner's device keeps the creator's ghost up to date (time trials count their first lap)
          if (this.gameMode === 'challenge' || tt) void this.creator.offer(this.world.def.id, e.lapTimes[0]!, replay);
          if (this.gameMode === 'creator') {
            void this.creator.finished(e.lapTimes[0]!, replay);
          } else if (this.gameMode === 'challenge') {
            void this.challenge.finished(e.lapTimes[0]!, replay);
          } else if (this.gameMode === 'live') {
            // the board first: it resets the status line the live note goes in
            this.offerBoard();
            this.showLiveResults();
            // others still racing: watch them, the results in a corner until everyone is home
            this.startWatching();
          } else if (tt) {
            this.ui.showResults(e.totalMs, e.lapTimes, newPb);
            this.ui.challengeFriend(true, newPb);
            if (this.series) this.showSeriesResults(e.lapTimes, replay);
            this.offerBoard();
            const rung = this.rung;
            if (rung && rung.trackId === this.world.def.id && e.totalMs < rung.totalMs) {
              $('#submit-status').textContent = `You beat ${rung.name}'s time!`;
            }
            // the ladder: after a new best, Race again races the next time up
            if (newPb && this.rungPick === 'auto') void this.showBoard();
            const run = this.lastResult;
            const stillShowing = () => this.lastResult === run && this.screen === 'finished' && this.gameMode === 'timetrial';
            if (!this.series) void this.creator.offerFromTimeTrial(this.world.def.id, e.lapTimes[0]!, replay, stillShowing);
          } else {
            this.showRaceResults();
            this.offerBoard();
          }
        }, 1700);
        break;
      }
      default:
    }
  }

  private showRaceResults() {
    const standings = this.sim.standings().map((r) => ({
      name: r.spec.name,
      color: r.spec.color,
      timeMs: r.finishTime === null ? null : r.race.lapTimes.reduce((a, b) => a + b, 0),
      you: r === this.player,
    }));
    this.ui.showRaceResults(standings, this.player.race.lapTimes);
    const gp = this.gp;
    if (!gp) return;
    const key = (r: Racer) => (r === this.player ? 'you' : r.spec.name);
    const racers = this.sim.standings();
    gp.setResult(racers.map(key));
    const rows = gp.standings().map((row) => {
      const r = racers.find((x) => key(x) === row.key);
      return { name: row.key, color: r?.spec.color ?? 0, points: row.points, gained: row.gained, you: row.key === 'you' };
    });
    const n = gp.trackIds.length;
    const champ = rows[0]?.you;
    this.ui.showGrandPrix({
      title: gp.isLast ? (champ ? 'Grand Prix champion!' : 'Grand Prix final standings') : `Grand Prix · after race ${gp.index + 1} of ${n}`,
      rows,
    });
    this.ui.resultButtons(gp.isLast ? 'New Grand Prix' : 'Next race', false);
  }

  // ---------------------------------------------------------------- live

  /** Before each step: put each rival where their phone says, a little in the past; or let the AI drive. */
  private feedRival(lr: LiveRace) {
    for (const rv of lr.rivals) {
      const r = rv.racer;
      if (!r.spec.remote) continue;
      const slot = this.live.slotOf(rv.seat);
      const gone = !slot || slot.left || Date.now() - rv.lastPoseAt > RECONNECT_GRACE_MS;
      // a rival the room says has finished is done racing, not gone (their poses stop a few seconds later)
      if (r.race.phase === 'racing' && gone && r.finishTime === null && slot?.finishMs == null) {
        this.sim.takeOver(r, STAND_IN);
        rv.ai = true;
        lr.ai = true;
        this.ui.toast(`${rv.name} lost connection. The AI drives for them.`, 3000);
        continue;
      }
      const p = rv.buffer.sample(this.liveClock(lr) - RIVAL_DELAY_S);
      const k = r.kart;
      this.sim.setRemotePose(r, p ?? { x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: 0, drift: 0 });
    }
  }

  /** After each step: sample our kart 20 times a second, send three at a time. */
  /**
   * Seconds since GO on the room's clock, for pose times. Not sim.sinceGo:
   * that is this player's race time, which stops at their finish, so poses
   * sent after it all carried the same time (and were dropped) and the rival
   * froze short of the line, then was "taken over" by the AI.
   */
  private liveClock(lr: LiveRace): number {
    return lr.ticks * STEP - RACE_COUNTDOWN_S;
  }

  private sendPose(lr: LiveRace) {
    const p = this.player;
    if (p.race.phase === 'countdown') return;
    // a few seconds after the finish is enough for the rival to see us cross the line
    if (lr.finishedAt !== null && Date.now() - lr.finishedAt > 5000) return;
    if (lr.steps++ % POSE_EVERY !== 0) return;
    const k = p.kart;
    lr.outbox.push({ t: this.liveClock(lr), x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: forwardSpeed(k), drift: k.driftDir, progress: this.sim.progress(p),
      driftLevel: k.driftDir !== 0 ? k.driftLevel : 0, boostTime: k.boostTime, boostPower: k.boostPower, boostStrength: k.boostStrength,
    });
    if (lr.outbox.length >= POSES_PER_FRAME) {
      this.live.sendPoses(lr.outbox);
      lr.outbox = [];
    }
  }

  /**
   * While we're still racing: a rival who crossed the line gets a callout,
   * then a counter of how far behind them we are (it grows until we finish).
   */
  private updateFinishGap(lr: LiveRace) {
    const el = $('#finish-gap');
    const racing = this.player.finishTime === null && this.player.race.phase === 'racing';
    let first: LiveRival | null = null;
    for (const rv of lr.rivals) {
      if (rv.doneMs === null) {
        const ms = rv.ai ? this.rivalTimeMs(rv) : this.live.slotOf(rv.seat)?.finishMs ?? null;
        if (ms === null) continue;
        rv.doneMs = ms;
        if (racing) this.ui.toast(`${rv.name} finished!`, 2000);
      }
      if (!first || rv.doneMs < first.doneMs!) first = rv;
    }
    if (!racing || !first) {
      if (!el.classList.contains('hidden')) el.classList.add('hidden');
      return;
    }
    const behind = Math.max(0, this.sim.sinceGo * 1000 - first.doneMs!);
    const text = `${first.name} finished · +${(behind / 1000).toFixed(1)} s`;
    if (el.textContent !== text) el.textContent = text;
    el.classList.remove('hidden');
  }

  /** At our finish: who beat us, who we beat, for the record against each friend. */
  private recordHeadToHead(lr: LiveRace, mineMs: number) {
    for (const rv of lr.rivals) {
      if (this.live.slotOf(rv.seat)?.left) continue;
      const theirs = rv.ai ? null : this.live.slotOf(rv.seat)?.finishMs ?? null;
      recordHeadToHead(rv.name, theirs === null || theirs > mineMs);
    }
  }

  /** Our place by finish: 1 + the rivals with a better time. */
  private livePlace(): number {
    const lr = this.liveRace;
    const mine = this.player.finishTime;
    if (!lr || mine === null) return this.player.place;
    return 1 + lr.rivals.filter((r) => {
      const t = this.rivalTimeMs(r);
      return t !== null && t < mine * 1000;
    }).length;
  }

  /** A rival's race time in ms once they've finished: the AI's, or the one their phone reported (checked when their replay arrives). */
  private rivalTimeMs(r: LiveRival): number | null {
    if (r.ai) return r.racer.finishTime === null ? null : r.racer.race.lapTimes.reduce((a, b) => a + b, 0);
    const res = this.live.result(r.seat);
    if (res.checked === 'bad' || this.live.slotOf(r.seat)?.left) return null;
    return res.ms;
  }

  private liveRoomChanged() {
    if (this.resultsShown && this.gameMode === 'live') {
      this.showLiveResults();
      this.updateWatching();
    }
  }

  private showLiveResults() {
    const lr = this.liveRace;
    if (!lr) return;
    const p = this.player;
    const mine = p.finishTime === null ? null : p.race.lapTimes.reduce((a, b) => a + b, 0);
    const rows = [
      { name: this.settings.name || 'You', color: p.spec.color, timeMs: mine, you: true },
      ...lr.rivals.map((r) => ({ name: r.ai ? `${r.name} (AI)` : r.name, color: r.racer.spec.color, timeMs: this.rivalTimeMs(r), you: false })),
    ];
    // finished first; a rival with no time yet goes below
    rows.sort((a, b) => (a.timeMs ?? Infinity) - (b.timeMs ?? Infinity));
    this.ui.showRaceResults(rows, p.race.lapTimes);
    $('#submit-status').textContent = this.live.resultNote(lr.rivals);
    const gp = this.live.gpStandings();
    const you = this.live.view?.you ?? 0;
    this.ui.showGrandPrix(gp && {
      title: gp.title,
      rows: gp.rows.map((r) => ({
        name: r.slot === you ? this.settings.name || 'You' : lr.rivals.find((x) => x.seat === r.slot)?.name ?? this.live.slotOf(r.slot)?.name ?? 'Rival',
        color: r.slot === you ? p.spec.color : lr.rivals.find((x) => x.seat === r.slot)?.racer.spec.color ?? 0,
        points: r.points,
        gained: r.gained,
        you: r.slot === you,
      })),
    });
    this.ui.resultButtons(this.live.againLabel(), false);
  }

  // ---------------------------------------------------------------- practice

  /** The room's clock in seconds (wrapped), for practice poses: every phone shares it. */
  private practiceClock(): number {
    return (this.live.serverNow() % PRACTICE_CLOCK_WRAP_MS) / 1000;
  }

  /** Before each practice step: friends on the same map where their phones say; the rest hidden. */
  private feedPractice(pr: Practice) {
    const now = this.practiceClock();
    for (const rv of pr.rivals) {
      const slot = this.live.slotOf(rv.seat);
      const here = !!slot && slot.connected && slot.practice === pr.map && Date.now() - rv.lastPoseAt < 2000;
      if (here && slot.name !== rv.name) rv.name = slot.name;
      // someone new in the seat, or a colour changed in their Garage
      if (here && slot.color !== null && slot.color !== rv.racer.spec.color && KART_COLORS[slot.color]) this.remodel(rv.racer, slot.color);
      const p = here ? rv.buffer.sample(now - RIVAL_DELAY_S) : null;
      const model = this.models[rv.racer.index]!;
      if (model.root.visible !== !!p) model.setVisible(!!p);
      if (p) this.sim.setRemotePose(rv.racer, p);
    }
  }

  private sendPracticePose(pr: Practice) {
    if (pr.steps++ % POSE_EVERY !== 0) return;
    const k = this.player.kart;
    pr.outbox.push({ t: this.practiceClock(), x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: forwardSpeed(k), drift: k.driftDir, progress: 0,
      driftLevel: k.driftDir !== 0 ? k.driftLevel : 0, boostTime: k.boostTime, boostPower: k.boostPower, boostStrength: k.boostStrength,
    });
    if (pr.outbox.length >= POSES_PER_FRAME) {
      this.live.sendPoses(pr.outbox, true);
      pr.outbox = [];
    }
  }

  /** A kart in a new colour (a practising friend's). */
  private remodel(r: Racer, color: number) {
    r.spec = { ...r.spec, color };
    const old = this.models[r.index]!;
    this.scene.remove(old.root);
    old.dispose();
    const m = new KartModel(KART_COLORS[color]!, false, null);
    this.scene.add(m.root);
    this.models[r.index] = m;
  }

  // ---------------------------------------------------------------- spectate

  /** Live rivals still on track (not home, not gone): the karts a finished player can watch. */
  private stillRacing(): LiveRival[] {
    const lr = this.liveRace;
    if (!lr) return [];
    return lr.rivals.filter((rv) => {
      if (rv.ai) return rv.racer.finishTime === null;
      const slot = this.live.slotOf(rv.seat);
      return !!slot && !slot.left && slot.finishMs === null && rv.doneMs === null;
    });
  }

  /** Finished a live race with others still out there: follow one of them, the results shrink to a corner. */
  private startWatching() {
    const racing = this.stillRacing();
    if (!racing.length) return;
    // the kart nearest the line first: it's the next to finish
    racing.sort((a, b) => this.sim.progress(b.racer) - this.sim.progress(a.racer));
    this.watch(racing[0]!.seat);
  }

  private watch(seat: number) {
    this.watching = seat;
    this.chase.orbit = 0;
    this.chase.snap();
    const rv = this.liveRace?.rivals.find((r) => r.seat === seat);
    $('#spectate-name').textContent = `Watching ${rv?.name ?? 'Rival'}`;
    $('#spectate').classList.remove('hidden');
    $('#results').classList.add('mini');
  }

  /** ◀ / ▶, ←/→ or a tap: the next kart still racing. */
  private watchNext(dir: 1 | -1) {
    const racing = this.stillRacing();
    if (this.watching === null || !racing.length) return;
    const i = racing.findIndex((r) => r.seat === this.watching);
    const next = racing[(i + dir + racing.length) % racing.length]!;
    if (next.seat !== this.watching) this.watch(next.seat);
  }

  /** Everyone's home (or we left): the camera back on our kart, the results full size. */
  private stopWatching() {
    if (this.watching === null) return;
    this.watching = null;
    this.chase.orbit = this.screen === 'finished' ? 0.25 : this.chase.orbit;
    this.chase.snap();
    $('#spectate').classList.add('hidden');
    $('#results').classList.remove('mini');
  }

  /** While watching: move on when the kart we follow finishes; stop when nobody is left racing. */
  private updateWatching() {
    if (this.watching === null) return;
    const racing = this.stillRacing();
    if (!racing.length) this.stopWatching();
    else if (!racing.some((r) => r.seat === this.watching)) this.watch(racing[0]!.seat);
  }

  /** The kart the camera follows: ours, or the one we watch. */
  private cameraRacer(): Racer {
    const rv = this.watching === null ? undefined : this.liveRace?.rivals.find((r) => r.seat === this.watching);
    return rv?.racer ?? this.player;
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
      model.update(v, dt, this.time);
      // a practice kart for a seat that isn't on this map stays hidden, effects too
      if (dt > 0 && model.root.visible) this.emitEffects(r, v, model, dt);
    }

    const p = this.player;
    const v = this.views[this.cameraRacer().index]!;
    this.chase.lookBack = this.screen === 'race' && !this.paused && this.input.lookBack;
    this.updateGhost(dt);
    this.chase.update(v, dt, this.time);
    this.updateRivalTag();
    this.world.track.update(this.time);
    this.boxView?.update(this.time, dt, this.chase.camera.position);
    this.world.scenery.update(this.time, this.chase.camera.position);
    if (dt > 0 && this.celebrate > 0) this.confetti(v, dt);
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
        lapMs: r.currentLapTime * 1000,
        speedKmh: (forwardSpeed(k) >= 0 ? horizontalSpeed(k) : 0) * 3.6,
        bestLapMs: this.gameMode === 'challenge' ? this.challenge.leaderLapMs : this.gameMode === 'creator' ? this.creator.lapMs : this.pb.bestLapMs,
        driftLevel: k.driftDir !== 0 ? k.driftLevel : 0,
      });
      if (this.gameMode === 'race' || this.gameMode === 'live') this.ui.setPlace(p.place);
      this.ui.setItems(p.items);
      const level = k.boostTime > 0 && k.boostStrength > 1.3 ? 3 : k.boostTime > 0 && k.boostStrength > 1.1 ? 2 : 1;
      const next = p.comboTimer > 0 && p.items > 0 && p.comboLevel < 3 ? p.comboLevel + 1 : 0;
      this.ui.setCombo(next, level);
      // nudge a player who sits on stored boosts: a TAP! bubble on the button
      this.boostIdle = p.items > 0 && r.phase === 'racing' && k.boostTime <= 0 ? this.boostIdle + dt : 0;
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
   * The strip along the top: every kart's progress through the whole race,
   * and the time gap to the kart just ahead and just behind.
   */
  private updateStrip(dt: number) {
    const sim = this.sim;
    const total = sim.path.length * sim.opts.laps;
    const p = this.player;
    this.ui.updateStrip(sim.racers.map((r) => Math.max(0, Math.min(1, sim.progress(r) / total))));
    this.stripTimer -= dt;
    if (this.stripTimer > 0 || (this.gameMode !== 'race' && this.gameMode !== 'live')) return;
    this.stripTimer = 0.25; // gaps update a few times a second so they're readable
    const order = sim.standings();
    const i = order.indexOf(p);
    // seconds at the player's current pace (at least a jog, so it never blows up)
    const pace = Math.max(15, horizontalSpeed(p.kart));
    const gap = (r: Racer | undefined) =>
      r && p.race.phase === 'racing' ? { name: r.spec.name, color: r.spec.color, s: Math.abs(sim.progress(r) - sim.progress(p)) / pace } : null;
    this.ui.setGaps(gap(order[i - 1]), gap(order[i + 1]));
  }

  /** Live rivals' names float over their karts, so each stands apart from yours even in the same colour. */
  private updateRivalTag() {
    const rivals = this.liveRace?.rivals ?? this.practice?.rivals;
    const show = !!rivals && (this.screen === 'race' || this.screen === 'finished');
    const me = this.views[this.cameraRacer().index]!;
    for (const tag of this.rivalTags) {
      const rv = show ? rivals!.find((r) => r.tag === tag && this.models[r.racer.index]!.root.visible) : undefined;
      if (!rv) {
        if (!tag.classList.contains('hidden')) tag.classList.add('hidden');
        continue;
      }
      const v = this.views[rv.racer.index]!;
      const p = TAG_POS.set(v.x, v.y + 1.7, v.z).project(this.chase.camera);
      const far = Math.hypot(v.x - me.x, v.z - me.z) > 160;
      const visible = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1 && !far;
      if (tag.dataset.name !== rv.name) {
        tag.dataset.name = rv.name;
        tag.textContent = rv.name;
        tag.style.setProperty('--kart', cssColor(rv.racer.spec.color));
      }
      tag.classList.toggle('hidden', !visible);
      if (visible) {
        const x = ((p.x + 1) / 2) * window.innerWidth;
        const y = ((1 - p.y) / 2) * window.innerHeight;
        tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      }
    }
  }

  private updateGhost(dt: number) {
    const race = this.race;
    // a challenge races the leader's ghost, racing the creator theirs; a time trial, your own best lap and a board time
    const g = this.gameMode === 'challenge' ? this.challenge.ghost : this.gameMode === 'creator' ? this.creator.ghost : this.ghostLap;
    const on = !!race && this.settings.ghost && this.screen === 'race' && this.gameMode !== 'race' && this.gameMode !== 'live'
      && this.gameMode !== 'practice' && race.phase === 'racing';
    const t = race?.currentLapTime ?? 0;
    this.ownGhost.update(g, t, on, dt, this.time);
    const rung = this.gameMode === 'timetrial' && this.rung?.trackId === this.world.def.id ? this.rung : null;
    this.boardGhost.update(rung?.lap ?? null, t, on, dt, this.time);
    this.boardGhost.placeTag(on && rung ? rung.name : null, this.chase.camera, this.views[this.player.index]!);
  }

  private emitEffects(racer: Racer, v: KartState, model: KartModel, dt: number) {
    // Skip particles for karts far from the camera; they'd be a few pixels.
    const cam = this.chase.camera.position;
    const far = Math.hypot(v.x - cam.x, v.z - cam.z) > 90;
    const angle = v.yaw - model.driftAngle;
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
    model.rearWheels.forEach((w, i) => {
      const p = toWorld(w.x, 0.1, w.z);
      this.skids.add(racer.index * 2 + i, drifting ? p : null);
      if (!drifting || far) return;
      const count = Math.round((v.driftLevel > 0 ? 70 : 35) * dt + r() * 0.6);
      for (let n = 0; n < count; n++) {
        const vx = back.x * (2 + r() * 3) + (r() - 0.5) * 3;
        const vz = back.z * (2 + r() * 3) + (r() - 0.5) * 3;
        if (v.driftLevel > 0) {
          this.sparks.emit(p.x, p.y + 0.1, p.z, vx, 2 + r() * 3, vz, DRIFT_COLORS[v.driftLevel], 0.22 + r() * 0.12, 0.25 + r() * 0.2);
        } else {
          this.smoke.emit(p.x, p.y + 0.2, p.z, vx * 0.4, 0.6 + r(), vz * 0.4, DRIFT_COLORS[0], 0.7 + r() * 0.5, 0.5 + r() * 0.3);
        }
      }
    });
    if (far) return;

    // Stalled engine: puffs of dark smoke
    if (v.stallTime > 0) {
      for (const e of model.exhausts) {
        if (r() > dt * 14) continue;
        const p = toWorld(e.x, e.y, e.z - 0.3);
        this.smoke.emit(p.x, p.y, p.z, back.x * 1.5 + (r() - 0.5), 1 + r(), back.z * 1.5 + (r() - 0.5), STALL_SMOKE, 0.6 + r() * 0.4, 0.7);
      }
    }

    // Boost exhaust
    if (v.boostPower > 0.1) {
      // x2 / x3 item combos burn pink / purple
      const color = v.boostStrength > 1.3 ? COMBO_PURPLE : v.boostStrength > 1.1 ? COMBO_PINK : v.boostTime > 0.8 ? DRIFT_COLORS[1] : DRIFT_COLORS[2];
      for (const e of model.exhausts) {
        const p = toWorld(e.x, e.y, e.z - 0.6);
        for (let n = 0; n < 2; n++) {
          this.sparks.emit(
            p.x, p.y, p.z,
            back.x * 6 + (r() - 0.5), (r() - 0.2) * 1.5, back.z * 6 + (r() - 0.5),
            color, 0.35 + r() * 0.2, 0.18 + r() * 0.1,
          );
        }
      }
    }

    // Dust off the road
    if (Math.abs(racer.proj.lateral) > this.world.def.width / 2 + 0.6 && speed > 4) {
      const dust = this.dust.setHex(this.world.def.palette.dust ?? 0xb9a77a);
      for (const w of model.rearWheels) {
        if (r() > speed * dt * 1.2) continue;
        const p = toWorld(w.x, 0.15, w.z);
        this.smoke.emit(p.x, p.y, p.z, back.x * 2 + (r() - 0.5), 0.8 + r(), back.z * 2 + (r() - 0.5), dust, 0.9 + r() * 0.5, 0.6);
      }
    }
  }

  private readonly dust = new Color();

  /** A pop of colour where a boost box was taken. */
  private boxBurst(i: number) {
    const b = this.sim.boxes[i];
    if (!b) return;
    const cam = this.chase.camera.position;
    if (Math.hypot(b.x - cam.x, b.z - cam.z) > 120) return;
    const r = Math.random;
    for (let n = 0; n < 40; n++) {
      const a = r() * Math.PI * 2;
      const c = CONFETTI[n % CONFETTI.length]!;
      this.sparks.emit(b.x, 1.3, b.z, Math.cos(a) * (3 + r() * 5), 2 + r() * 5, Math.sin(a) * (3 + r() * 5), c, 0.3 + r() * 0.2, 0.4 + r() * 0.3);
    }
  }

  /** Confetti fountain over the kart for a podium finish. */
  private confetti(v: KartState, dt: number) {
    this.celebrate = Math.max(0, this.celebrate - dt);
    const r = Math.random;
    const count = Math.round(140 * dt + r());
    for (let i = 0; i < count; i++) {
      const c = CONFETTI[Math.floor(r() * CONFETTI.length)]!;
      const a = r() * Math.PI * 2;
      this.sparks.emit(v.x, v.y + 2, v.z, Math.cos(a) * (2 + r() * 4), 7 + r() * 6, Math.sin(a) * (2 + r() * 4), c, 0.35 + r() * 0.2, 1.2 + r() * 0.6);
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

const STALL_SMOKE = new Color(0x55585f);
const CONFETTI = [0xffd23f, 0xff4d4d, 0x46b4ff, 0x36c275, 0xd36bff, 0xffffff].map((c) => new Color(c));

type FsDoc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

function fullscreenSupported(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

function isFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

function toggleFullscreen() {
  const d = document as FsDoc;
  const el = document.documentElement as FsEl;
  if (isFullscreen()) {
    if (d.exitFullscreen) void d.exitFullscreen();
    else d.webkitExitFullscreen?.();
  } else if (el.requestFullscreen) {
    el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  } else {
    el.webkitRequestFullscreen?.();
  }
}
