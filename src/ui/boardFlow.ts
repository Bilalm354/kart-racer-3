import { trackEvent, type RaceKind } from '../services/analytics';
import { createLeaderboard, cleanName, ScoreRejected, type ScoreEntry, type ScoreSubmit } from '../services/leaderboard';
import {
  formatTime, load, loadPersonalBest, loadSavedGhosts, save, savePersonalBest, saveSettings, type PersonalBest, type Settings,
} from '../services/storage';
import type { GhostLap } from '../sim/ghost';
import type { Replay } from '../sim/replay';
import type { TrialSeries } from '../sim/trialSeries';
import { ALL_TRACKS, AUTO_NAME, allTracksRuleset, rampageBoard } from '../shared/scoreRules';
import { shareOrCopy } from './dailyFlow';
import { RAMPAGE_RULES } from '../shared/trackRules';
import { pointsText } from '../rampage/rampageView';
import { dailyMedalFor } from './dailyMedals';
import { cupTrack } from '../track/cups';
import { dailyDate, dailyId, todayUtc } from '../track/daily';
import { aheadOf, namesOf, passed, type BoardRow } from './dailyRivals';
import { DailyPush } from './dailyPush';
import { NameEntry } from './nameEntry';
import type { TrackDef } from '../track/tracks';
import type { SetupKind, SetupMode } from './setupFlow';
import { $, type UI } from './ui';

/** Where a finished run goes on the leaderboard. */
export type BoardRun = Pick<ScoreSubmit, 'mode' | 'difficulty' | 'slot' | 'gridSize'>;
/** The race just finished, as the results and the board see it. */
export interface FinishedRun {
  totalMs: number;
  lapTimes: number[];
  replay?: Replay;
  board?: BoardRun;
  /** a Rampage: its points and karts wrecked (the board ranks points) */
  score?: number;
  takedowns?: number;
  /** ...and how long the run lasted */
  seconds?: number;
  /** what was raced, for the anonymous counts */
  kind?: RaceKind;
  /** already on the global board: a rename posts it again */
  saved?: boolean;
}
/** What this device last posted to a board: a time, or a Rampage's points. */
interface Posted {
  name: string;
  totalMs: number;
  score?: number;
}
/** A board time whose ghost a Time Trial races. */
export interface Rung {
  trackId: string;
  id: number;
  name: string;
  totalMs: number;
  lap: GhostLap | null;
  /** the download failed (after a retry): the board says so, and a tap tries again */
  failed?: boolean;
}

export interface BoardHost {
  tracks: TrackDef[];
  /** ?bot: the autopilot races, so nothing posts by itself */
  bot: boolean;
  settings(): Settings;
  trackId(): string;
  trackLength(): number;
  ruleset(): string;
  pb(): PersonalBest;
  screen(): 'title' | 'race' | 'finished';
  gameMode(): string;
  /** online races: our grid slot and how many karts started */
  gridSlot(): number;
  gridSize(): number;
  /** the online race was at Easy speed: it never goes on a board */
  liveEasy(): boolean;
  setupMode(): SetupMode;
  setupKind(): SetupKind;
  lastResult(): FinishedRun | null;
  series(): TrialSeries | null;
  toTitle(): void;
  click(): void;
  /** the Settings "Ghost" toggle, turned on by picking a ghost to race */
  ghostsOn(): void;
  challengeFromTrial(trackId: string, lapTimes: number[], replay: Replay | undefined, name: string, ready: () => void): Promise<string | null>;
}

/**
 * The leaderboard side of the game: the Time Trial setup's board and ghost pick
 * (the "rung"), posting finished runs, the All tracks total, and the board name.
 */
export class BoardFlow {
  readonly leaderboard = createLeaderboard();
  /** the board time whose ghost you race: the next rung above your PB, or one picked on the board */
  rung: Rung | null = null;
  /** 'auto' = the next rung up; null = none; or the board id picked */
  rungPick: 'auto' | number | null = 'auto';
  private boardEntries: ScoreEntry[] = [];
  /** on a daily, who the last posted run passed (closest first): the Share message names them */
  passedRows: BoardRow[] = [];

  /** "Tell me if someone beats this" under a daily post's results */
  readonly push = new DailyPush();

  /** "NEW ENTRY!" over the first results that go on a board */
  private readonly nameEntry: NameEntry;
  /** posts go up one at a time: a name typed while the run is still posting renames that row, not adds one */
  private posting: Promise<void> = Promise.resolve();

  constructor(private readonly ui: UI, private readonly host: BoardHost) {
    this.nameEntry = new NameEntry(ui, (name) => void this.submitAs(name), () => ui.setNaming('link'));
  }

  /** A new track: back to racing the next rung up. */
  resetRung() {
    this.rung = null;
    this.rungPick = 'auto';
  }

  /** Time Trial setup: the selected track's top 10. */
  async showBoard() {
    if (this.host.setupMode() === 'timetrial' && this.host.setupKind() === 'all') {
      await this.showSeriesBoard();
      return;
    }
    // only Time Trial shows a board before the race
    if (this.host.setupMode() === 'race') return;
    const id = this.host.trackId();
    const pbMs = this.host.pb().totalMs;
    const medal = dailyDate(id) !== null && pbMs !== null ? dailyMedalFor(pbMs, this.host.trackLength()).medal : null;
    this.ui.setTitlePb(pbMs, medal);
    $('#lb-ghost-note').textContent = '';
    $('#lb-source').textContent = '';
    $('#lb-list').innerHTML = '<li class="empty">Loading…</li>';
    const entries = await this.leaderboard.top(id, this.host.ruleset(), 10);
    // the player may have picked another track or mode while this loaded
    if (id !== this.host.trackId() || this.host.setupKind() === 'all' || this.host.setupMode() !== 'timetrial') return;
    $('#lb-source').textContent = this.leaderboard.label;
    $('#lb-modes-note').classList.toggle('hidden', !entries.some((e) => (e.mode ?? 'tt') !== 'tt'));
    this.boardEntries = entries;
    // only Time Trial runs have a ghost to race
    const raceable = entries.filter((e) => e.id !== undefined);
    let pick: ScoreEntry | undefined;
    if (this.rungPick === 'auto') {
      // the next rung: the slowest time that still beats yours (no PB yet: the last on the board)
      const pb = this.host.pb().totalMs;
      pick = raceable.filter((e) => pb === null || e.totalMs < pb).pop();
    } else if (this.rungPick !== null) {
      pick = [...raceable, ...this.savedEntries()].find((e) => e.id === this.rungPick);
    }
    this.setRung(pick ?? null);
    this.renderBoard();
  }

  /** Time Trial setup, All tracks: the totals board and your best total. */
  private async showSeriesBoard() {
    const ruleset = allTracksRuleset();
    this.ui.setTitlePb(loadPersonalBest(ALL_TRACKS, ruleset).totalMs);
    $('#lb-source').textContent = '';
    $('#lb-ghost-note').textContent = '';
    $('#lb-modes-note').classList.add('hidden');
    $('#lb-saved-wrap').classList.add('hidden');
    $('#lb-list').innerHTML = '<li class="empty">Loading…</li>';
    const entries = await this.leaderboard.top(ALL_TRACKS, ruleset, 10);
    if (this.host.setupKind() !== 'all') return;
    $('#lb-source').textContent = `All tracks · ${this.leaderboard.label}`;
    this.ui.renderLeaderboard('#lb-list', entries);
  }

  /** Which board entry the race being finished would make (null: challenges and the creator's runs). */
  boardRun(): BoardRun | null {
    if (this.host.gameMode() === 'timetrial') return { mode: 'tt' };
    if (this.host.gameMode() === 'rampage') return { mode: 'rampage' };
    // a daily raced against CPU karts (3 laps) has no board: the daily's board is the 1-lap Time Trial
    if (this.host.gameMode() === 'race' && dailyDate(this.host.trackId())) return null;
    // nor does a track raced only in cups
    if (cupTrack(this.host.trackId())) return null;
    if (this.host.gameMode() === 'race') return { mode: 'bots', difficulty: this.host.settings().difficulty };
    if (this.host.gameMode() === 'live' && this.host.liveEasy()) return null;
    if (this.host.gameMode() === 'live') return { mode: 'online', slot: this.host.gridSlot(), gridSize: this.host.gridSize() };
    return null;
  }

  /** A new board name, from Settings or the plate's name box. Never reposts: the next better time goes up under it. */
  rename(name: string) {
    this.host.settings().name = name;
    saveSettings(this.host.settings());
    $<HTMLInputElement>('#settings-name').value = name;
    if (this.host.screen() === 'finished' && !$('#board-rename').classList.contains('hidden')) {
      this.ui.setNaming('named');
      this.ui.setBoardStatus(`Your next better lap posts as ${name}.`);
    }
  }

  /** Name plate on: show the name box under it, with a nudge while the player is still "Racer 1234". */
  syncPlateName() {
    const on = this.host.settings().kartPlate;
    const box = $<HTMLInputElement>('#plate-name');
    $('.plate-name').classList.toggle('hidden', !on);
    const hint = $('#plate-hint');
    hint.classList.toggle('hidden', !on || !!this.host.settings().name);
    if (!on) return;
    if (document.activeElement !== box) box.value = this.host.settings().name;
    box.placeholder = this.boardName();
    hint.textContent = `Your plate says ${this.boardName()}. Pick a name: it's your board name too.`;
  }

  /**
   * The name laps are posted under: the one the player typed, else a made-up
   * "Racer 1234" kept on this device, so a first race still makes the board.
   */
  boardName(): string {
    if (this.host.settings().name) return this.host.settings().name;
    let auto = load<string>('autoName', '');
    if (!auto) {
      auto = `Racer ${1000 + Math.floor(Math.random() * 9000)}`;
      save('autoName', auto);
    }
    return auto;
  }

  /**
   * Results: every finished race posts by itself when its 3-lap total beats
   * what this device last posted for the track. The ?bot autopilot
   * waits for the button, so it never fills the real boards. The name box renames.
   */
  offerBoard() {
    this.passedRows = [];
    const run = this.host.lastResult();
    if (!run?.board) {
      this.ui.hideBoard();
      return;
    }
    const name = this.boardName();
    const posted = this.posted(run);
    const points = run.score !== undefined;
    // a rename doesn't repost: the new name goes up with the next better time (a Rampage needs a point to post)
    const better = points ? (run.score ?? 0) > (posted?.score ?? 0) : !posted || run.totalMs < posted.totalMs;
    // the name box only for a player still "Racer 1234" whose run goes on the board; a named player renames in Settings
    const named = !!this.host.settings().name;
    this.ui.offerBoard(this.host.bot ? 'bot' : named ? 'named' : better ? 'ask' : 'link');
    if (!this.host.bot && better) {
      void this.postRun(name);
      // not over an online race: the results share the screen with the karts still racing
      if (!named && this.host.gameMode() !== 'live') {
        this.nameEntry.offer(this.best({ name, totalMs: run.totalMs, ...(points ? { score: run.score } : {}) }));
      }
      return;
    }
    if (!this.host.bot && posted) this.ui.setBoardStatus(`Your best here is ${this.best(posted)}. Beat it to post a new one.`);
    void this.showResultsBoard(run, posted);
  }

  /** "0:41.235" or "31 points". */
  private best(p: Posted): string {
    return p.score !== undefined ? pointsText(p.score) : formatTime(p.totalMs);
  }

  /** The board a run goes on: its track's, or that track's Rampage board. */
  private boardId(run: FinishedRun | null): string {
    return run?.board?.mode === 'rampage' ? rampageBoard(this.host.trackId()) : this.host.trackId();
  }

  /** Whether a board row is this run (by name and time, or points). */
  private isMine(e: ScoreEntry, mine: Posted): boolean {
    return e.name.toLowerCase() === mine.name.toLowerCase() && (mine.score !== undefined ? e.score === mine.score : e.totalMs === mine.totalMs);
  }

  /** The Rampage step's board: the Scrapyard's top 10 by points. */
  async showRampageBoard(trackId = 'scrapyard') {
    $('#rampage-lb-source').textContent = '';
    $('#rampage-lb').innerHTML = '<li class="empty">Loading…</li>';
    // setup shows this before the Scrapyard is loaded, so not host.ruleset()
    const entries = await this.leaderboard.top(rampageBoard(trackId), RAMPAGE_RULES[trackId]?.ruleset ?? 'dev', 10);
    $('#rampage-lb-source').textContent = this.leaderboard.label;
    this.ui.renderLeaderboard('#rampage-lb', entries, undefined, undefined, 'No scores yet. Be the first!');
  }

  /** The scores to chase during a Rampage: the board without your own row. */
  async rampageRows(trackId = 'scrapyard'): Promise<{ name: string; score: number }[]> {
    const me = this.boardName().toLowerCase();
    const rows = await this.leaderboard.top(rampageBoard(trackId), RAMPAGE_RULES[trackId]?.ruleset ?? 'dev', 50);
    return rows.filter((e) => e.name.toLowerCase() !== me).map((e) => ({ name: e.name, score: e.score ?? 0 }));
  }

  /** Rampage results → Share: "I wrecked 23 karts in 47 s at the Scrapyard. Think you can beat it? 🏁" */
  async shareRampage(trackName: string, toast: (text: string, ms?: number) => void) {
    const run = this.host.lastResult();
    const url = `${location.origin}${location.pathname}?rampage`;
    await shareOrCopy('Kart Racer 3 Rampage', rampageShareText(run?.takedowns ?? 0, run?.seconds ?? 0, trackName), url, toast);
  }

  /** What this device last posted on this run's board and ruleset (posts from before totals-only had a best lap and maybe no total). */
  private posted(run: FinishedRun | null = this.host.lastResult()): Posted | null {
    return this.postedOn(this.boardId(run), this.host.ruleset());
  }

  private postedOn(id: string, ruleset: string): Posted | null {
    const p = load<{ name: string; totalMs?: number | null; score?: number } | null>(`posted:${id}:${ruleset}`, null);
    return p && typeof p.totalMs === 'number' ? { name: p.name, totalMs: p.totalMs, ...(typeof p.score === 'number' ? { score: p.score } : {}) } : null;
  }

  /** Under the results: #1 and the times either side of yours, each with its gap to you. */
  private async showResultsBoard(run: FinishedRun, mine: Posted | null): Promise<ScoreEntry[] | null> {
    const top = await this.leaderboard.top(this.boardId(run), this.host.ruleset(), 50);
    if (this.host.lastResult() !== run) return null;
    const me = mine ? top.findIndex((e) => this.isMine(e, mine)) : -1;
    if (me < 0) {
      this.ui.renderLeaderboard('#results-lb', top.slice(0, 5));
      return top;
    }
    const picks = new Set([0, me - 1, me, me + 1, ...(me === 0 ? [2] : [])].filter((i) => i >= 0 && i < top.length));
    this.ui.renderNeighbours('#results-lb', [...picks].sort((a, b) => a - b).map((i) => ({ rank: i + 1, entry: top[i]!, me: i === me })), top[me]!.score ?? top[me]!.totalMs);
    return top;
  }

  /** "#3 today" on a daily, "#3" elsewhere; null when your time isn't on the board. */
  private place(top: ScoreEntry[] | null, mine: Posted): string | null {
    const i = top?.findIndex((e) => this.isMine(e, mine)) ?? -1;
    if (i < 0) return null;
    return `#${i + 1}${dailyDate(this.host.trackId()) === todayUtc() ? ' today' : ''}`;
  }

  /** After each track of an All tracks run: every track's time so far, the total, and what's next. */
  showSeriesResults(lapTimes: number[], replay: Replay | undefined) {
    const series = this.host.series();
    if (!series) return;
    series.record({ trackId: this.host.trackId(), lapTimes, replay });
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
        name: this.host.tracks.find((t) => t.id === id)?.name ?? id,
        ms: series.runs[i]?.totalMs ?? null,
        current: i === series.index,
      })),
      totalMs: series.totalMs,
      canSubmit: series.done && series.runs.every((r) => r.replay !== undefined),
    });
    this.ui.resultButtons(series.done ? 'New run' : 'Next track', false);
    // the total posts by itself when it beats what this name has (the button stays, to post under another name)
    if (series.done && !this.host.bot && series.runs.every((r) => r.replay !== undefined)) {
      const posted = load<{ name: string; totalMs: number } | null>(`posted:${ALL_TRACKS}:${ruleset}`, null);
      const name = this.boardName();
      if (!posted || series.totalMs < posted.totalMs) void this.submitSeries(name);
      else $('#series-status').textContent = `Your best total is ${formatTime(posted.totalMs)}.`;
    }
  }

  /** The finished All tracks run to its own board: `auto` under the board name, else the name typed. */
  async submitSeries(auto?: string) {
    const series = this.host.series();
    if (!series?.done) return;
    const input = $<HTMLInputElement>('#name-input');
    const name = auto ?? (cleanName(input.value) || cleanName(this.host.settings().name));
    if (!name) {
      $('#series-status').textContent = 'Type your name in the box above first';
      this.ui.askName();
      return;
    }
    if (!auto) {
      this.host.settings().name = name;
      saveSettings(this.host.settings());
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
      if (!auto || this.host.settings().name) $('#series-submit').classList.add('hidden');
    } catch (e) {
      $('#series-status').textContent = e instanceof ScoreRejected ? e.message : 'Could not save that total';
    }
  }

  /** The setup screen's board, with a Ghost button on every time that has one. */
  private renderBoard() {
    // ghosts off in Settings: none is raced, so none may look picked
    const rung = this.host.settings().ghost ? this.rung : null;
    const picked = rung && !rung.failed ? rung.id : null;
    this.ui.renderLeaderboard('#lb-list', this.boardEntries, undefined, {
      picked,
      onPick: (e) => this.pickGhost(e),
    });
    // friends' runs from online races, kept on this device (ids below 0)
    const saved = this.savedEntries();
    $('#lb-saved-wrap').classList.toggle('hidden', !saved.length);
    if (saved.length) {
      this.ui.renderLeaderboard('#lb-saved', saved, undefined, {
        picked,
        onPick: (e) => this.pickGhost(e),
      });
    }
    const raceable = this.boardEntries.some((e) => e.id !== undefined) || saved.length > 0;
    $('#lb-ghost-note').textContent = rung?.failed
      ? `Couldn't load ${rung.name}'s ghost. Tap Ghost to try again.`
      : rung
        ? `Racing ${rung.name}'s ghost${this.rungPick === 'auto' ? ', the next time above yours. Tap Ghost to change.' : '. Tap it again for none.'}`
        : raceable ? 'Tap Ghost on a time to race it.' : '';
  }

  /**
   * A tap on Ghost. It only means "none" on a ghost you picked yourself: on the
   * one picked for you it keeps it, or tapping the ghost you want would lose it.
   */
  private pickGhost(e: ScoreEntry) {
    this.host.click();
    const { ghost } = this.host.settings();
    const off = ghost && this.rung?.id === e.id && !this.rung?.failed && this.rungPick === e.id;
    if (!ghost) this.host.ghostsOn();
    this.rungPick = off ? null : e.id!;
    this.setRung(off ? null : e);
    this.renderBoard();
  }

  /** This track's saved ghosts as board rows: their total, ids -1, -2, ... */
  private savedEntries(): ScoreEntry[] {
    return loadSavedGhosts(this.host.trackId(), this.host.ruleset()).map((g, i) => ({
      id: -1 - i, name: g.name, totalMs: g.lap.lapMs, bestLapMs: Math.min(...(g.lap.laps ?? [g.lap.lapMs])), createdAt: new Date(g.at).toISOString(),
    }));
  }

  private setRung(e: ScoreEntry | null) {
    const trackId = this.host.trackId();
    if (!e || e.id === undefined) {
      this.rung = null;
      return;
    }
    if (this.rung?.id === e.id && this.rung.trackId === trackId && !this.rung.failed) return;
    if (e.id < 0) {
      // a saved ghost: already here
      const g = loadSavedGhosts(trackId, this.host.ruleset())[-1 - e.id];
      this.rung = g ? { trackId, id: e.id, name: e.name, totalMs: g.lap.lapMs, lap: g.lap } : null;
      return;
    }
    const rung: Rung = { trackId, id: e.id, name: e.name, totalMs: e.totalMs, lap: null };
    this.rung = rung;
    // it may land after GO: the ghost joins as soon as it's here
    void this.loadGhost(rung, this.host.ruleset());
  }

  /** Download a rung's run, once more if it fails; still nothing: say so instead of racing no one. */
  private async loadGhost(rung: Rung, ruleset: string) {
    rung.lap = await this.leaderboard.ghost(rung.trackId, ruleset, rung.id) ?? await this.leaderboard.ghost(rung.trackId, ruleset, rung.id);
    if (rung.lap || this.rung !== rung) return;
    rung.failed = true;
    if (this.host.screen() === 'race') {
      if (this.host.gameMode() === 'timetrial' && this.host.settings().ghost) this.ui.toast(`Couldn't load ${rung.name}'s ghost`, 2500);
    } else if (this.host.trackId() === rung.trackId && this.host.setupKind() !== 'all') this.renderBoard();
  }

  /** Time Trial results → Share, with this run. */
  async challengeFromTrial() {
    const run = this.host.lastResult();
    if (!run) return;
    const input = $<HTMLInputElement>('#name-input');
    const name = cleanName(input.value) || cleanName(this.host.settings().name);
    if (!name) {
      $('#submit-status').textContent = 'Type your name first, then tap Share';
      this.ui.askName();
      return;
    }
    this.host.settings().name = name;
    saveSettings(this.host.settings());
    $('#submit-status').textContent = 'Creating your challenge…';
    const stillShowing = () => this.host.lastResult() === run && this.host.screen() === 'finished';
    const err = await this.host.challengeFromTrial(this.host.trackId(), run.lapTimes, run.replay, name, () => {
      if (stillShowing()) this.host.toTitle();
    });
    if (err && stillShowing()) $('#submit-status').textContent = err;
  }

  /** Results' name box: post this run under the typed name (and keep it). */
  async submitScore() {
    const input = $<HTMLInputElement>('#name-input');
    const name = cleanName(input.value);
    if (!name) {
      this.ui.setBoardStatus('Type a name first');
      input.focus();
      return;
    }
    await this.submitAs(name);
  }

  /** Keep `name` and post the run on the results under it. */
  private async submitAs(name: string) {
    this.host.settings().name = name;
    saveSettings(this.host.settings());
    $<HTMLInputElement>('#settings-name').value = name;
    // named now: the box gives way to the Change name link
    if (!this.host.bot) this.ui.setNaming('named');
    await this.postRun(name);
  }

  private postRun(name: string): Promise<void> {
    const run = this.host.lastResult();
    if (!run?.board) return Promise.resolve();
    this.ui.setBoardStatus('Saving…');
    // where it goes, fixed now: by its turn the player may be on another track
    const id = this.boardId(run);
    const ruleset = this.host.ruleset();
    this.posting = this.posting.catch(() => {}).then(() => this.post(run, id, ruleset, name));
    return this.posting;
  }

  private async post(run: FinishedRun, id: string, ruleset: string, name: string) {
    const prev = this.postedOn(id, ruleset);
    const points = run.score !== undefined;
    // named after posting as "Racer 1234": that row takes the new name (no duplicate)
    const was = prev && prev.name !== name && AUTO_NAME.test(prev.name) ? prev.name : undefined;
    const entry: ScoreSubmit = {
      ...run.board!,
      ruleset,
      name,
      totalMs: run.totalMs,
      bestLapMs: Math.min(...run.lapTimes),
      lapTimes: run.lapTimes,
      replay: run.replay,
      ...(was ? { was } : {}),
      ...(points ? { score: run.score } : {}),
    };
    const same = prev?.name === name || was ? prev : null;
    let mine: Posted | null;
    let status: string;
    // this run is the name's best (it stays on the board)
    const isBest = (m: Posted) => (points ? (entry.score ?? 0) >= (m.score ?? 0) : entry.totalMs <= m.totalMs);
    try {
      await this.leaderboard.submit(id, entry);
      if (run.kind && !run.saved && this.leaderboard.kind === 'global') {
        run.saved = true;
        trackEvent('score-saved', run.kind);
      }
      mine = points
        ? { name, totalMs: entry.totalMs, score: Math.max(entry.score ?? 0, same?.score ?? 0) }
        : { name, totalMs: Math.min(entry.totalMs, same?.totalMs ?? Infinity) };
      save(`posted:${id}:${ruleset}`, mine);
      // "Saved" only when the time is this name's new best
      status = isBest(mine) ? `${this.saved(name)}.` : `Your best here stays ${this.best(mine)} (${name}).`;
    } catch (e) {
      status = e instanceof ScoreRejected ? e.message : 'Could not save that time';
      mine = same;
    }
    if (this.host.lastResult() !== run) return;
    this.ui.setBoardStatus(status);
    const top = await this.showResultsBoard(run, mine);
    const place = mine && isBest(mine) ? this.place(top, mine) : null;
    if (place && this.host.lastResult() === run) {
      this.ui.setBoardStatus(`${this.saved(name)} · ${place}`);
      this.nameEntry.setPlace(place);
    }
    if (top && mine && dailyDate(id)) this.dailyPassed(top, mine, same?.totalMs ?? null, !!was && same?.totalMs === run.totalMs);
    // the board may already hold a better time under this name (another device, an older post)
    const row = top?.find((e) => e.name === name);
    if (row && this.host.lastResult() === run && mine?.name === name && (points ? (row.score ?? 0) > (entry.score ?? 0) : row.totalMs < entry.totalMs)) {
      this.ui.setBoardStatus(`Your best here stays ${this.best({ name, totalMs: row.totalMs, score: row.score })} (${name}).`);
    }
  }

  /**
   * A daily post: remember who is ahead (the title's "beat your time" alert
   * compares with it), and cheer whoever this run passed, with a nudge to share.
   */
  private dailyPassed(top: ScoreEntry[], mine: { name: string; totalMs: number }, prevMs: number | null, renamed: boolean) {
    const trackId = this.host.trackId();
    save(`dailyahead:${trackId}:${this.host.ruleset()}`, aheadOf(top, mine));
    // a push when someone passes you: today's board, on the real server only
    if (this.leaderboard.kind === 'global' && trackId === dailyId(todayUtc())) {
      void this.push.offer({ trackId, ruleset: this.host.ruleset(), name: mine.name, totalMs: mine.totalMs });
    }
    // the same run under the player's own name: who it passed still stands
    if (!renamed) this.passedRows = passed(top, mine, prevMs);
    if (!this.passedRows.length) return;
    $('#submit-status').textContent = `You passed ${namesOf(this.passedRows)}! Share it with them.`;
    $('#results-daily-share').classList.add('primary');
  }

  /** "Saved as Bilal" (global) or "Saved on this device as Bilal". */
  private saved(name: string): string {
    return this.leaderboard.kind === 'local' ? `Saved on this device as ${name}` : `Saved as ${name}`;
  }
}

/** Rampage's Share message: "I wrecked 23 karts in 47 s at the Scrapyard. Think you can beat it? 🏁" */
export function rampageShareText(takedowns: number, seconds: number, trackName: string): string {
  return `I wrecked ${takedowns} ${takedowns === 1 ? 'kart' : 'karts'} in ${seconds} s at the ${trackName}. Think you can beat it? 🏁`;
}
