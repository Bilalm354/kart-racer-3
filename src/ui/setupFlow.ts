import { RIVAL_COUNT } from '../sim/rivals';
import type { TrackDef } from '../track/tracks';
import { dailyArchive, dailyDate, dailyId, dailyLabel, todayUtc } from '../track/daily';
import { CUPS, cupById } from '../track/cups';
import { buildCups, renderCups, renderLevelTrophies } from './cupPicker';
import { UI, syncRovingTabindex, wireRadioGroup, miniMap } from './ui';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

/** Quick race (CPU karts) or Time Trial: picked on the title, never switched inside setup. */
export type SetupMode = 'race' | 'timetrial';
/** Quick race: one race or a Grand Prix. Time Trial: one track or all of them back to back. */
export type SetupKind = 'single' | 'all';
/** track: the 2x2 grid and tiles; cup: which Grand Prix cup; difficulty: Quick race's last step; board: Time Trial's last step; rampage, school: those cards' only step. */
export type SetupStep = 'track' | 'cup' | 'difficulty' | 'board' | 'rampage' | 'school';
/** What's selected on the track step: the highlighted track, Grand Prix / All tracks, a track drawn later, or a day's daily. */
export type SetupChoice = 'track' | 'all' | 'random' | 'daily';

export interface SetupHost {
  tracks: TrackDef[];
  currentTrackId(): string;
  selectTrack(id: string): void;
  /** the last fixed track picked (a daily is never remembered) */
  savedTrackId(): string;
  /** a track's name (a fixed track or a daily) */
  trackName(id: string): string;
  kind(mode: SetupMode): SetupKind;
  setKind(mode: SetupMode, kind: SetupKind): void;
  /** the Grand Prix cup picked last */
  cup(): string;
  setCup(id: string): void;
  /** fill the setup screen's board for the selected track */
  showBoard(): void;
  /** fill the Rampage step (Scrapyard map, facts, your best) */
  showRampage(): void;
  start(mode: SetupMode, kind: SetupKind): void;
  startRampage(): void;
  /** fill the driving school's step (the nine drills) */
  showSchool(): void;
  startSchool(): void;
  click(): void;
}

const TEXT: Record<SetupMode, { trackNote: string; all: string; allNote: string; boardNotes: Record<SetupKind, string> }> = {
  race: {
    trackNote: `You vs ${RIVAL_COUNT} CPU karts, 3 laps.`,
    all: 'Grand Prix',
    allNote: `${CUPS.length} cups to win`,
    boardNotes: { single: '', all: '' },
  },
  timetrial: {
    trackNote: 'Just you and the clock, 3 laps.',
    all: 'All tracks',
    allNote: 'Every track, one time',
    boardNotes: {
      single: 'Race the ghost of your best run and a time from the board.',
      all: 'Every track back to back, one total time. Each track still counts for its own best.',
    },
  },
};

/**
 * The screens between the title's mode cards and the race, one choice each:
 * track (2x2 grid, Grand Prix / All tracks, Random, and the Daily row with
 * its day arrows), then the cup (Grand Prix only), then difficulty (Quick race) or the board and ghost (Time
 * Trial), whose Play starts. The kart is not a step: a Garage chip on the last
 * step opens it only when wanted. The title's Daily card
 * skips straight to that day's board. It remembers the last choices.
 */
export class SetupFlow {
  mode: SetupMode = 'race';
  step: SetupStep = 'track';
  /** Selected on the track step. Random isn't remembered between visits. */
  choice: SetupChoice = 'track';
  /** the day on the Daily row */
  day = todayUtc();
  /** opened from the title's Daily card (or a ?daily= link): the board is the only step */
  private dailyOnly = false;
  /** opened from the title's Rampage card (or ?rampage): its board is the only step */
  private rampageOnly = false;
  /** opened from the title's Driving school card (or ?school): the drills are the only step */
  private schoolOnly = false;

  constructor(private readonly ui: UI, private readonly host: SetupHost) {
    const grid = $('#setup .setup-tracks');
    for (const t of host.tracks) {
      const b = document.createElement('button');
      b.className = 'track-card';
      b.setAttribute('role', 'radio');
      b.dataset.track = t.id;
      b.style.setProperty('--ground', '#' + t.palette.grass.toString(16).padStart(6, '0'));
      b.innerHTML = `${miniMap(t)}<span></span>`;
      b.querySelector('span')!.textContent = t.name;
      b.addEventListener('click', () => {
        host.click();
        this.pickTrack(t.id);
      });
      grid.appendChild(b);
    }
    document.querySelectorAll<HTMLElement>('#setup [data-choice]').forEach((b) =>
      b.addEventListener('click', () => {
        host.click();
        this.choose(b.dataset.choice === 'all' ? 'all' : b.dataset.choice === 'daily' ? 'daily' : 'random');
      }),
    );
    document.querySelectorAll<HTMLElement>('#setup [data-day]').forEach((b) =>
      b.addEventListener('click', () => {
        host.click();
        this.stepDay(Number(b.dataset.day));
      }),
    );
    wireRadioGroup($('#setup .setup-course'));
    buildCups((id) => {
      host.click();
      host.setCup(id);
      renderCups(id);
    });
  }

  /** The title's Quick race card. */
  openQuick() {
    this.open('race');
  }

  /** The title's Time Trial card. */
  openTrial() {
    this.open('timetrial');
  }

  open(mode: SetupMode) {
    this.mode = mode;
    this.dailyOnly = false;
    this.rampageOnly = false;
    this.schoolOnly = false;
    this.day = todayUtc();
    // a daily is never remembered: back to the last fixed track
    if (dailyDate(this.host.currentTrackId()) !== null) this.host.selectTrack(this.host.savedTrackId());
    this.choice = this.kind === 'all' ? 'all' : 'track';
    this.show('track');
    this.ui.overlay('setup', true);
  }

  /** After a cup: straight to the cup step, with this one picked. */
  openCups(cup: string) {
    this.open('race');
    this.host.setKind('race', 'all');
    this.host.setCup(cup);
    this.choice = 'all';
    this.show('cup');
  }

  close() {
    this.ui.overlay('setup', false);
  }

  get isOpen(): boolean {
    return !$('#setup').classList.contains('hidden');
  }

  get kind(): SetupKind {
    return this.host.kind(this.mode);
  }

  /** The selected track changed (a tap here, a challenge, Random): highlight the choice. */
  syncTrack(id: string) {
    const course = $('#setup .setup-course');
    course.querySelectorAll<HTMLElement>('[data-track]').forEach((c) => {
      const on = this.choice === 'track' && c.dataset.track === id;
      c.classList.toggle('current', c.dataset.track === id);
      c.setAttribute('aria-checked', String(on));
    });
    course.querySelectorAll<HTMLElement>('[data-choice]').forEach((c) => c.setAttribute('aria-checked', String(c.dataset.choice === this.choice)));
    syncRovingTabindex(course);
  }

  /** Next: from the track step the cup (Grand Prix), difficulty (Quick race) or board (Time Trial); from the cup, difficulty. */
  next() {
    if (this.step === 'cup') {
      this.show('difficulty');
      return;
    }
    if (this.step !== 'track') return;
    this.confirmTrack();
    this.show(this.mode === 'race' ? (this.kind === 'all' ? 'cup' : 'difficulty') : 'board');
  }

  /** Back one step; from the first, close. */
  back() {
    if (this.step === 'track' || this.dailyOnly || this.rampageOnly || this.schoolOnly) this.close();
    else this.show(this.step === 'difficulty' && this.kind === 'all' ? 'cup' : 'track');
  }

  /** The title's Daily card or a ?daily= link: Time Trial, straight to that day's board. */
  openDaily(date: string) {
    this.mode = 'timetrial';
    this.dailyOnly = true;
    this.rampageOnly = false;
    this.schoolOnly = false;
    this.host.selectTrack(dailyId(date));
    this.choice = 'daily';
    this.host.setKind('timetrial', 'single');
    this.show('board');
    this.ui.overlay('setup', true);
    this.focusStep();
  }

  /** The title's Rampage card or a ?rampage link: straight to the Scrapyard's board, Play. */
  openRampage() {
    this.dailyOnly = false;
    this.rampageOnly = true;
    this.schoolOnly = false;
    this.show('rampage');
    this.ui.overlay('setup', true);
    this.focusStep();
  }

  /** The title's Driving school card, a ?school link or All drills: the nine drills, Watch and Play. */
  openSchool() {
    this.dailyOnly = false;
    this.rampageOnly = false;
    this.schoolOnly = true;
    this.show('school');
    this.ui.overlay('setup', true);
    this.focusStep();
  }

  /** Tap on a track card: select it (the world behind loads it). */
  pickTrack(id: string) {
    this.choice = 'track';
    this.host.selectTrack(id);
    this.syncTrack(id);
  }

  /** Tap on Grand Prix / All tracks, Random or the Daily row: select it. */
  choose(choice: SetupChoice) {
    this.choice = choice;
    this.syncTrack(this.host.currentTrackId());
  }

  /** The Daily row's arrows: an older (-1) or newer (+1) day, which also selects the daily. */
  stepDay(dir: number) {
    const days = dailyArchive(); // newest first
    const i = days.indexOf(this.day);
    const next = days[Math.max(0, Math.min(days.length - 1, (i < 0 ? 0 : i) - dir))];
    if (next) this.day = next;
    this.renderDay();
    this.choose('daily');
  }

  private renderDay() {
    const days = dailyArchive();
    const i = days.indexOf(this.day);
    $('#setup-daily-day').textContent = this.day === todayUtc() ? 'Today' : dailyLabel(this.day);
    $<HTMLButtonElement>('#setup [data-day="1"]').disabled = i <= 0;
    $<HTMLButtonElement>('#setup [data-day="-1"]').disabled = i < 0 || i >= days.length - 1;
  }

  /** Leaving the track step: load what was picked (Random draws now). */
  private confirmTrack() {
    if (this.choice === 'daily') this.host.selectTrack(dailyId(this.day));
    else if (dailyDate(this.host.currentTrackId()) !== null) this.host.selectTrack(this.host.savedTrackId());
    if (this.choice === 'random') {
      const others = this.host.tracks.filter((t) => t.id !== this.host.currentTrackId());
      const pick = others[Math.floor(Math.random() * others.length)];
      if (pick) this.host.selectTrack(pick.id);
      // the drawn track is what races now: Back shows it picked
      this.choice = 'track';
    }
    this.host.setKind(this.mode, this.choice === 'all' ? 'all' : 'single');
  }

  /** The last step's Play. */
  go() {
    this.close();
    if (this.schoolOnly) this.host.startSchool();
    else if (this.rampageOnly) this.host.startRampage();
    else this.host.start(this.mode, this.kind);
  }

  private show(step: SetupStep) {
    this.step = step;
    const t = TEXT[this.mode];
    document.querySelectorAll<HTMLElement>('#setup .setup-step').forEach((s) => s.classList.toggle('hidden', s.dataset.step !== step));
    this.renderHeading();
    // the board step's day picker may have moved the day: the Daily row follows it
    const onDay = dailyDate(this.host.currentTrackId());
    if (step === 'track' && onDay && this.choice === 'daily') this.day = onDay;
    // the Daily row: 3 laps vs CPU (Quick race) or that day's 1-lap board (Time Trial)
    this.renderDay();
    $('#setup-all-name').textContent = t.all;
    $('#setup-all-note').textContent = t.allNote;
    this.syncTrack(this.host.currentTrackId());
    // the Garage chip: on the last step only, never a step of its own
    $('#setup .setup-garage').classList.toggle('hidden', step === 'track' || step === 'cup' || step === 'school');
    if (step === 'cup') renderCups(cupById(this.host.cup()).id);
    if (step === 'difficulty') renderLevelTrophies(this.kind === 'all' ? cupById(this.host.cup()).id : null);
    if (step === 'rampage') this.host.showRampage();
    if (step === 'school') this.host.showSchool();
    if (step === 'board') this.host.showBoard();
    else $('#setup').classList.remove('day-swipe');
    if (this.isOpen) this.focusStep();
  }

  /** The step's title and note; the board step's title is the track, so a new day on the picker renames it. */
  renderHeading() {
    const step = this.step;
    const t = TEXT[this.mode];
    const all = this.kind === 'all';
    const here = all ? t.all : this.host.trackName(this.host.currentTrackId());
    let title: string;
    let note: string;
    if (step === 'rampage') {
      title = 'Rampage';
      note = 'Wreck as many karts as you can.';
    } else if (step === 'school') {
      title = 'Driving school';
      note = '';
    } else if (step === 'track') {
      title = 'Pick a track';
      note = t.trackNote;
    } else if (step === 'cup') {
      title = 'Grand Prix';
      note = 'Four races, most points wins the trophy.';
    } else if (step === 'difficulty') {
      title = 'How fast?';
      note = all ? `${cupById(this.host.cup()).name} · 4 races vs ${RIVAL_COUNT} CPU karts.` : `${here} · you vs ${RIVAL_COUNT} CPU karts, 3 laps.`;
    } else {
      title = here;
      note = t.boardNotes[all ? 'all' : 'single'];
    }
    $('#setup-title').textContent = title;
    $('#setup-note').textContent = note;
    $('#setup-note').classList.toggle('hidden', !note);
  }

  private focusStep() {
    const step = $(`#setup [data-step="${this.step}"]`);
    const target = step.querySelector<HTMLElement>('.btn.primary');
    target?.focus({ preventScroll: true });
    $('#setup .panel').scrollTop = 0;
  }
}
