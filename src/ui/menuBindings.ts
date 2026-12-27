import { wireTouchLayout } from './touchLayout';
import { wireResultsMore } from './resultsMore';
import type { Sound } from '../audio/sound';
import type { Input, SteerMode } from '../core/input';
import type { LiveRaceGlue } from '../liveRace';
import { kartCss, type KartLook, type Livery } from '../render/kartModel';
import { cleanName } from '../services/leaderboard';
import { load, saveSettings, type Settings } from '../services/storage';
import type { GrandPrix } from '../sim/grandPrix';
import type { Difficulty } from '../sim/rivals';
import type { TrialSeries } from '../sim/trialSeries';
import type { TrackDef } from '../track/tracks';
import { todayUtc } from '../track/daily';
import type { BoardFlow } from './boardFlow';
import { ChallengeFlow } from './challengeFlow';
import { CreatorFlow } from './creatorFlow';
import { fullscreenSupported, isFullscreen, toggleFullscreen } from './fullscreen';
import { Garage } from './garage';
import { bindInstall } from './install';
import { LiveFlow, type LiveRaceStart } from './liveFlow';
import { SetupFlow } from './setupFlow';
import type { DailyFlow } from './dailyFlow';
import { $, miniMap, type UI, wireRadioGroup } from './ui';
import { rampageBestKey } from '../rampage/rampageGlue';
import { medalFor, pointsText, rampageFacts } from '../rampage/rampageView';
import { SCRAPYARD } from '../track/scrapyard';
import { loadSchoolBests, suggestedDrill, type SchoolGlue } from '../school/schoolGlue';
import { buildDrillGrid, renderDrills } from './schoolView';

/** What the player is doing in a race (GameMode in game.ts). */
export type MenuMode = 'race' | 'timetrial' | 'challenge' | 'creator' | 'live' | 'practice' | 'rampage' | 'school' | 'climb';

export interface MenuHost {
  tracks: TrackDef[];
  touch: boolean;
  sound: Sound;
  input: Input;
  board: BoardFlow;
  liveGlue: LiveRaceGlue;
  daily: DailyFlow;
  /** a track's name: a fixed track or a daily */
  trackName(id: string): string;
  /** Results → Share on a daily */
  shareDaily(): void;
  settings(): Settings;
  screen(): 'title' | 'race' | 'finished';
  gameMode(): MenuMode;
  paused(): boolean;
  gp(): GrandPrix | null;
  series(): TrialSeries | null;
  trackId(): string;
  reducedMotion(): boolean;
  kartLook(): KartLook;
  selectTrack(id: string): void;
  startRace(mode: MenuMode, liveStart?: LiveRaceStart): void;
  startGrandPrix(): void;
  /** after a cup won: the cup to pick next; null: the same one again */
  cupAfter(): string | null;
  startSeries(): void;
  restart(): void;
  toTitle(keepRoom?: boolean): void;
  setPaused(p: boolean): void;
  startPractice(map: string): void;
  /** the driving school's drills: which is picked, start one, or watch it done */
  school: SchoolGlue;
  startSchool(id: string, demo: boolean): void;
  /** BOOST / Shift on the grid: the rocket start */
  pressStart(): void;
  setupAttract(): void;
  applyQuality(): void;
  applyMotion(): void;
  /** show or hide the race HUD's track map after the setting changes */
  applyTrackMap(): void;
}

/** The menus' flows, built here and kept by Game. */
export interface MenuFlows {
  garage: Garage;
  setup: SetupFlow;
  live: LiveFlow;
  creator: CreatorFlow;
  challenge: ChallengeFlow;
}

/**
 * Every DOM listener of the menus: title, setup, pause, settings, results,
 * the live and challenge dialogs, sound, steering, full screen, the kart editor.
 * Builds the menu flows and hands them back.
 */
export function bindMenus(ui: UI, host: MenuHost): MenuFlows {
  const { sound, input, board, liveGlue } = host;
  const settings = host.settings();
  const f = {} as MenuFlows;
  /** The title's Garage button wears your kart's colour. */
  const syncGarageButton = () => {
    document.querySelectorAll<HTMLElement>('.garage-btn').forEach((b) => b.style.setProperty('--kart', kartCss(settings.kartColor)));
  };

  document.body.classList.toggle('is-touch', host.touch);
  input.attachTouch(ui.touch);
  wireResultsMore();
  wireTouchLayout(ui.touch, (size) => input.setStickSize(size));
  input.onPause = () => {
    if (host.screen() === 'race') host.setPaused(!host.paused());
  };
  input.onRestart = () => {
    // a challenge try can't be restarted halfway, only quit; nor a Climb race (it would be a free retry)
    if (host.screen() === 'race' && !['challenge', 'live', 'climb'].includes(host.gameMode())) host.restart();
  };
  input.onStartPress = () => host.pressStart();

  const on = (sel: string, fn: (el: HTMLElement) => void) =>
    document.querySelectorAll<HTMLElement>(sel).forEach((el) =>
      el.addEventListener('click', () => {
        sound.unlock();
        sound.click();
        fn(el);
      }),
    );

  // one kart editor: the setup screen's kart step and the Garage share it
  f.garage = new Garage(ui, {
    kartColor: () => settings.kartColor,
    kartLook: () => host.kartLook(),
    editorShown: () => board.syncPlateName(),
  });
  on('[data-action="garage"]', () => f.garage.open());
  on('#garage [data-action="close"]', () => f.garage.close());
  syncGarageButton();

  // the title's mode cards open the setup screen; Play starts the race
  f.setup = new SetupFlow(ui, {
    tracks: host.tracks,
    currentTrackId: () => host.trackId(),
    selectTrack: (id) => host.selectTrack(id),
    savedTrackId: () => settings.trackId,
    trackName: (id) => host.trackName(id),
    kind: (mode) => (mode === 'race' ? settings.raceKind : settings.trialKind),
    setKind: (mode, kind) => {
      if (mode === 'race') settings.raceKind = kind;
      else settings.trialKind = kind;
      saveSettings(settings);
    },
    cup: () => settings.cup,
    setCup: (id) => {
      settings.cup = id;
      saveSettings(settings);
    },
    showBoard: () => {
      host.daily.renderBoard(host.trackId());
      void board.showBoard();
    },
    showRampage: () => {
      $('#rampage-map').innerHTML = miniMap(SCRAPYARD, true);
      $('#rampage-facts').textContent = rampageFacts();
      const best = load<number | null>(rampageBestKey(), null);
      const medal = medalFor(best ?? 0).medal;
      $('#rampage-best').textContent = pointsText(best) + (medal ? ` · ${medal}` : '');
      void board.showRampageBoard();
    },
    startRampage: () => host.startRace('rampage'),
    showSchool: () => renderDrills(loadSchoolBests(), host.school.drill),
    startSchool: () => host.startSchool(host.school.drill.id, false),
    start: (mode, kind) => {
      if (kind === 'all') {
        if (mode === 'race') host.startGrandPrix();
        else host.startSeries();
      } else host.startRace(mode);
    },
    click: () => {
      sound.unlock();
      sound.click();
    },
  });
  on('[data-action="quick"]', () => f.setup.openQuick());
  on('[data-action="trial"]', () => f.setup.openTrial());
  on('[data-action="daily"]', () => f.setup.openDaily(todayUtc()));
  on('[data-action="climb"], [data-action="climb-go"]', () => host.startRace('climb'));
  on('[data-action="rampage"]', () => f.setup.openRampage());
  buildDrillGrid((id) => {
    sound.click();
    host.school.pick(id, false);
    renderDrills(loadSchoolBests(), host.school.drill);
  });
  on('[data-action="school"]', () => {
    host.school.pick(suggestedDrill(loadSchoolBests()).id, false);
    f.setup.openSchool();
  });
  on('[data-action="school-demo"]', () => {
    f.setup.close();
    host.startSchool(host.school.drill.id, true);
  });
  on('[data-action="school-watch"]', () => host.startSchool(host.school.drill.id, true));
  on('[data-action="school-skip"]', () => host.startSchool(host.school.drill.id, false));
  on('[data-action="school-next"]', () => host.startSchool((host.school.next ?? host.school.drill).id, false));
  on('[data-action="school-list"]', () => {
    host.toTitle();
    f.setup.openSchool();
  });
  on('#setup [data-action="go"]', () => f.setup.go());
  on('#setup [data-action="next"]', () => f.setup.next());
  on('#setup [data-action="back"]', () => f.setup.back());
  on('[data-action="code"]', () => {
    f.live.open('join');
  });
  on('[data-action="how"]', () => ui.overlay('how', true));
  on('#how [data-action="close"]', () => ui.overlay('how', false));
  on('[data-action="tt-challenge"]', () => void board.challengeFromTrial());
  on('[data-action="daily-share"]', () => host.shareDaily());
  on('[data-action="rampage-share"]', () => void board.shareRampage(SCRAPYARD.name, (t, ms) => ui.toast(t, ms)));
  on('[data-action="settings"]', () => {
    $<HTMLInputElement>('#settings-name').value = settings.name;
    ui.overlay('settings', true);
  });
  // results → Add your name: the box under the result; Change name: Settings with its name box focused
  on('[data-action="rename"]', () => {
    if (!settings.name) {
      ui.askName();
      return;
    }
    $<HTMLInputElement>('#settings-name').value = settings.name;
    ui.overlay('settings', true);
    $<HTMLInputElement>('#settings-name').focus();
  });
  $('#settings-name').addEventListener('change', () => {
    const box = $<HTMLInputElement>('#settings-name');
    const name = cleanName(box.value);
    box.value = name;
    // an empty box keeps the old name: clearing it would hand the board back to "Racer 1234"
    if (!name || name === settings.name) {
      box.value = settings.name;
      return;
    }
    board.rename(name);
  });
  on('#settings [data-action="close"]', () => ui.overlay('settings', false));
  on('[data-action="resume"]', () => host.setPaused(false));
  on('[data-action="restart"]', () => host.restart());
  // practice laps end back in the room's lobby, not on the title
  on('[data-action="quit"]', () => (host.gameMode() === 'school' ? (host.toTitle(), f.setup.openSchool()) : host.gameMode() === 'practice' && host.screen() === 'race' && f.live.inRoom ? f.live.endPractice() : host.toTitle()));
  on('[data-action="again"]', () => {
    const gp = host.gp();
    const series = host.series();
    if (host.gameMode() === 'challenge') f.challenge.raceAgain();
    else if (host.gameMode() === 'live') f.live.rematch();
    else if (gp) {
      if (!gp.isLast) {
        gp.next();
        host.selectTrack(gp.trackId);
        host.startRace('race');
      } else {
        // the cup is over: the next one to win, or this one again
        const next = host.cupAfter();
        if (next) {
          host.toTitle();
          f.setup.openCups(next);
        } else host.startGrandPrix();
      }
    } else if (series) {
      if (series.next()) {
        host.selectTrack(series.trackId);
        host.startRace('timetrial');
      } else host.startSeries();
    } else host.startRace(host.gameMode());
  });
  on('[data-action="series-submit"]', () => void board.submitSeries());
  f.live = new LiveFlow(ui, {
    tracks: host.tracks,
    currentTrackId: () => host.trackId(),
    selectTrack: (id) => host.selectTrack(id),
    name: () => settings.name,
    setName: (name) => {
      settings.name = name;
      saveSettings(settings);
    },
    kartColor: () => settings.kartColor,
    kartLook: () => {
      const l = host.kartLook();
      return { livery: l.livery, number: l.number, plate: l.plate ?? null };
    },
    colorCss: (i) => kartCss(i),
    tryChallenge: (code) => f.challenge.find(code),
    startLive: (start) => host.startRace('live', start),
    roomChanged: () => liveGlue.liveRoomChanged(),
    rivalPoses: (p, seat, practice) => liveGlue.rivalPoses(p, seat, practice),
    toast: (t) => ui.toast(t, 3500),
    idle: () => host.screen() === 'title',
    toLobby: () => host.toTitle(true),
    startPractice: (map) => host.startPractice(map),
    practising: () => (liveGlue.practice && host.screen() === 'race' ? liveGlue.practice.map : null),
  });
  on('[data-action="live-open"]', () => {
    f.challenge.close();
    if (f.live.inRoom) f.live.rematch(false);
    else f.live.open();
  });
  on('[data-action="live-go"]', () => f.live.go());
  on('[data-action="live-back"]', () => f.live.leave());
  on('[data-action="live-lobby"]', () => f.live.rematch(false));
  on('[data-action="live-ready"]', () => f.live.toggleReady());
  on('[data-action="live-share"]', () => void f.live.share());
  on('[data-action="live-track"]', () => f.live.pickTrack(true));
  on('[data-action="live-track-done"]', () => f.live.pickTrack(false));
  on('[data-action="live-practice"]', () => f.live.choosePractice(true));
  on('[data-action="live-practice-back"]', () => f.live.choosePractice(false));
  on('[data-action="live-practice-end"]', () => f.live.endPractice());
  on('[data-action="spectate-prev"]', () => liveGlue.watchNext(-1));
  on('[data-action="spectate-next"]', () => liveGlue.watchNext(1));
  // while watching: ←/→ or a tap on the race switches kart
  window.addEventListener('keydown', (e) => {
    if (liveGlue.watching === null || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    liveGlue.watchNext(e.key === 'ArrowLeft' ? -1 : 1);
  });
  $('#app').addEventListener('pointerdown', (e) => {
    if (liveGlue.watching !== null && !(e.target as Element).closest('.panel, button')) liveGlue.watchNext(1);
  });
  on('#live [data-action="close"]', () => f.live.leave());
  f.creator = new CreatorFlow(ui, {
    tracks: host.tracks,
    selectTrack: (id) => host.selectTrack(id),
    name: () => settings.name,
    toast: (t) => ui.toast(t, 3500),
    openChallenge: (view, note) => {
      host.toTitle();
      f.challenge.adopt(view, note);
    },
    // on top of the new challenge's lobby, which is there when they leave
    waitLive: (code, trackId, creatorName) => {
      f.live.waitForCreator(code, trackId, creatorName);
    },
  });
  f.challenge = new ChallengeFlow(ui, {
    tracks: host.tracks,
    currentTrackId: () => host.trackId(),
    selectTrack: (id) => host.selectTrack(id),
    name: () => settings.name,
    setName: (name) => {
      settings.name = name;
      saveSettings(settings);
    },
    race: () => host.startRace('challenge'),
    raceCreator: () => host.startRace('creator'),
    toast: (t) => ui.toast(t, 3500),
    tryLive: (code, notFound) => f.live.openCode(code, notFound),
  });
  on('[data-action="ch-create"]', () => void f.challenge.create());
  on('[data-action="ch-race"]', () => f.challenge.race());
  on('[data-action="ch-share"]', () => void f.challenge.share());
  on('[data-action="ch-back"]', () => f.challenge.back());
  on('[data-action="cr-race"]', () => void f.challenge.raceCreator((id, status) => f.creator.load(id, status)));
  on('[data-action="cr-challenge"]', () => void f.creator.challenge());
  on('#challenge [data-action="close"]', () => f.challenge.close());
  on('[data-action="menu"]', () => host.toTitle());
  on('[data-action="fullscreen"]', () => toggleFullscreen());
  $('#pause-btn').addEventListener('click', () => host.setPaused(true));
  // Escape closes the info dialogs (in a race it pauses and resumes, see input.ts)
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const top = ui.topDialog();
    if (top === 'setup') f.setup.back();
    else if (top === 'garage') f.garage.close();
    else if (top === 'how' || top === 'settings' || top === 'challenge' || top === 'install') ui.overlay(top, false);
    else if (top === 'live' && !f.live.back()) f.live.leave();
  });
  document.querySelectorAll<HTMLElement>('[role="radiogroup"]').forEach(wireRadioGroup);

  bindInstall(ui, on);

  // Sound: a quick mute everywhere, and a volume per group
  const groups = ['music', 'engine', 'effects'] as const;
  for (const g of groups) sound.setVolume(g, settings.volumes[g]);
  sound.muted = settings.muted;
  ui.setMuted(settings.muted);
  on('[data-action="mute"]', () => {
    settings.muted = !settings.muted;
    sound.muted = settings.muted;
    ui.setMuted(settings.muted);
    saveSettings(settings);
  });
  ui.buildSoundSettings(settings.volumes, (g, v) => {
    settings.volumes[g] = v;
    sound.setVolume(g, v);
    // moving a slider up is a clear sign they want sound
    if (v > 0 && settings.muted) {
      settings.muted = false;
      sound.muted = false;
      ui.setMuted(false);
    }
    saveSettings(settings);
  });
  sound.playMusic(true);

  // Touch steering style
  const applySteer = () => {
    input.configureTouch(settings.steerMode);
    ui.setSteerSettings(settings.steerMode);
  };
  applySteer();
  const applyBrake = () => {
    input.showBrake(settings.brakeButton);
    ui.setToggle('brake', settings.brakeButton);
  };
  applyBrake();
  on('[data-toggle="brake"]', () => {
    settings.brakeButton = !settings.brakeButton;
    saveSettings(settings);
    applyBrake();
  });
  on('[data-steer-mode]', (el) => {
    settings.steerMode = el.dataset.steerMode as SteerMode;
    saveSettings(settings);
    applySteer();
  });

  // Full screen where the browser allows it (not iPhone Safari).
  const fsOk = fullscreenSupported();
  document.querySelectorAll<HTMLElement>('.fs-btn').forEach((b) => b.classList.toggle('hidden', !fsOk));
  const syncFs = () => document.body.classList.toggle('is-fullscreen', isFullscreen());
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);

  ui.setDifficulty(settings.difficulty);
  on('[data-difficulty]', (el) => {
    settings.difficulty = el.dataset.difficulty as Difficulty;
    ui.setDifficulty(settings.difficulty);
    saveSettings(settings);
  });

  const qualityLabel = () => `Quality: ${settings.quality}`;
  ui.setToggle('ghost', settings.ghost);
  ui.setToggle('quality', null, qualityLabel());
  host.applyMotion();
  ui.setToggle('map', settings.trackMap);
  on('[data-toggle="map"]', () => {
    settings.trackMap = !settings.trackMap;
    ui.setToggle('map', settings.trackMap);
    saveSettings(settings);
    host.applyTrackMap();
  });
  on('[data-toggle="ghost"]', () => {
    settings.ghost = !settings.ghost;
    ui.setToggle('ghost', settings.ghost);
    saveSettings(settings);
  });
  on('[data-toggle="quality"]', () => {
    const order: Settings['quality'][] = ['auto', 'high', 'low'];
    settings.quality = order[(order.indexOf(settings.quality) + 1) % order.length]!;
    ui.setToggle('quality', null, qualityLabel());
    saveSettings(settings);
    host.applyQuality();
  });
  on('[data-toggle="motion"]', () => {
    settings.reduceMotion = !host.reducedMotion();
    saveSettings(settings);
    host.applyMotion();
  });
  // follow the system setting live, until the player picks one in the menu
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => host.applyMotion());

  ui.buildKartPicker(settings.kartColor, (i) => {
    sound.unlock();
    sound.click();
    settings.kartColor = i;
    saveSettings(settings);
    f.garage.refresh();
    syncGarageButton();
    // rivals in an online room see the new colour from the next race
    f.live.sendLook();
    if (host.screen() === 'title') host.setupAttract();
  });
  const liveries = $('.livery-picker');
  const syncLivery = () =>
    liveries.querySelectorAll<HTMLElement>('[data-livery]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.livery === settings.kartLivery)));
  syncLivery();
  liveries.querySelectorAll<HTMLElement>('[data-livery]').forEach((b) =>
    b.addEventListener('click', () => {
      sound.unlock();
      sound.click();
      settings.kartLivery = b.dataset.livery as Livery;
      saveSettings(settings);
      syncLivery();
      f.garage.refresh();
      f.live.sendLook();
    }),
  );
  const numberBox = $<HTMLInputElement>('#kart-number');
  numberBox.value = settings.kartNumber === null ? '' : String(settings.kartNumber);
  numberBox.addEventListener('input', () => {
    numberBox.value = numberBox.value.replace(/\D/g, '').slice(0, 2);
    const n = parseInt(numberBox.value, 10);
    settings.kartNumber = n >= 1 && n <= 99 ? n : null;
    saveSettings(settings);
    f.garage.refresh();
    f.live.sendLook();
  });

  const plateBtn = $('[data-toggle="plate"]');
  plateBtn.setAttribute('aria-pressed', String(settings.kartPlate));
  plateBtn.addEventListener('click', () => {
    sound.unlock();
    sound.click();
    settings.kartPlate = !settings.kartPlate;
    saveSettings(settings);
    plateBtn.setAttribute('aria-pressed', String(settings.kartPlate));
    board.syncPlateName();
    f.garage.refresh();
    f.live.sendLook();
    if (host.screen() === 'title') host.setupAttract();
    // unnamed: the plate would read "Racer 1234", so offer the name box straight away
    if (settings.kartPlate && !settings.name) $('#plate-name').focus();
  });
  // the plate's name box is the board name, same as Settings
  const plateName = $<HTMLInputElement>('#plate-name');
  plateName.addEventListener('change', () => {
    const name = cleanName(plateName.value);
    if (!name || name === settings.name) {
      plateName.value = settings.name;
      return;
    }
    board.rename(name);
    board.syncPlateName();
    f.garage.refresh();
    f.live.sendLook();
    if (host.screen() === 'title') host.setupAttract();
  });
  plateName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') plateName.blur();
  });

  $('#submit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    void board.submitScore();
  });

  const link = document.querySelector<HTMLAnchorElement>('#source-link');
  if (link) link.href = 'https://github.com/Bilalm354/kart-racer-3';

  return f;
}
