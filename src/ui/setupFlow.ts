import type { TrackDef } from '../track/tracks';
import type { BoardKind } from '../services/leaderboard';
import { UI, syncRovingTabindex, miniMap } from './ui';
import { KartPreview } from '../render/kartPreview';
import type { KartLook } from '../render/kartModel';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type SetupMode = 'race' | 'timetrial';
/** Quick Race: one race or a Grand Prix. Time Trial: one track or all of them back to back. */
export type SetupKind = 'single' | 'all';
/** kart: difficulty + colour; track: the 2x2 grid; board: Time Trial's leaderboard and ghost. */
export type SetupStep = 'kart' | 'track' | 'board';

export interface SetupHost {
  tracks: TrackDef[];
  currentTrackId(): string;
  selectTrack(id: string): void;
  kind(mode: SetupMode): SetupKind;
  setKind(mode: SetupMode, kind: SetupKind): void;
  /** fill the setup screen's board for the selected track */
  showBoard(): void;
  start(mode: SetupMode, kind: SetupKind): void;
  kartColor(): number;
  kartLook(): KartLook;
  click(): void;
}

const TEXT: Record<SetupMode, { title: string; kartNote: string; all: string; allNote: string; boardNotes: Record<SetupKind, string> }> = {
  race: {
    title: 'Quick Race',
    kartNote: 'Pick your kart.',
    all: 'Grand Prix',
    allNote: 'Every track, 10 / 7 / 5 / 3 points',
    boardNotes: { single: '', all: '' },
  },
  timetrial: {
    title: 'Time Trial',
    kartNote: 'Just you, your ghost and the clock.',
    all: 'All tracks',
    allNote: 'Every track back to back, one total',
    boardNotes: {
      single: 'Race your best lap\'s ghost and a time from the board.',
      all: 'Every track back to back, one total time. Each track still counts for its own best.',
    },
  },
};

/**
 * The screens between the title's mode cards and the race, one choice each:
 * kart (difficulty and colour), then track (2x2 grid, Grand Prix / All tracks, Random).
 * Quick Race starts as soon as a track is tapped; Time Trial shows the track's board
 * and ghost pick first. It remembers the last choices, so a returning player taps Next and a track.
 */
export class SetupFlow {
  mode: SetupMode = 'race';
  step: SetupStep = 'kart';
  /** Which board shows on Time Trial's board step. */
  board: BoardKind = 'tt';

  private readonly preview = new KartPreview($<HTMLCanvasElement>('#setup-kart'));

  constructor(private readonly ui: UI, private readonly host: SetupHost) {
    const grid = $('#setup .setup-tracks');
    for (const t of host.tracks) {
      const b = document.createElement('button');
      b.className = 'track-card';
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
    const tabs = $('#setup .lb-tabs');
    tabs.querySelectorAll<HTMLElement>('[data-board]').forEach((b) =>
      b.addEventListener('click', () => {
        host.click();
        this.board = b.dataset.board === 'laps' ? 'laps' : 'tt';
        this.syncTabs();
        host.showBoard();
      }),
    );
  }

  private syncTabs() {
    const tabs = $('#setup .lb-tabs');
    tabs.querySelectorAll<HTMLElement>('[data-board]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.board === this.board)));
    syncRovingTabindex(tabs);
    $('#lb-laps-note').classList.toggle('hidden', this.board !== 'laps');
  }

  open(mode: SetupMode) {
    this.mode = mode;
    this.board = 'tt';
    this.show('kart');
    this.ui.overlay('setup', true);
  }

  close() {
    this.preview.hide();
    this.ui.overlay('setup', false);
  }

  get isOpen(): boolean {
    return !$('#setup').classList.contains('hidden');
  }

  get kind(): SetupKind {
    return this.host.kind(this.mode);
  }

  /** The selected track changed elsewhere (a challenge, Random). */
  syncTrack(id: string) {
    $('#setup .setup-tracks').querySelectorAll<HTMLElement>('[data-track]').forEach((c) => c.classList.toggle('current', c.dataset.track === id));
  }

  /** The kart colour, livery or number was picked: turn the preview into it. */
  previewKart() {
    this.preview.setKart(this.host.kartColor(), this.host.kartLook());
  }

  next() {
    this.show('track');
  }

  /** Back one step; from the first, close. */
  back() {
    if (this.step === 'board') this.show('track');
    else if (this.step === 'track') this.show('kart');
    else this.close();
  }

  pickTrack(id: string) {
    this.host.selectTrack(id);
    this.host.setKind(this.mode, 'single');
    if (this.mode === 'race') this.go();
    else this.show('board');
  }

  /** Grand Prix (Quick Race) or All tracks (Time Trial). */
  pickAll() {
    this.host.setKind(this.mode, 'all');
    if (this.mode === 'race') this.go();
    else this.show('board');
  }

  go() {
    this.close();
    this.host.start(this.mode, this.kind);
  }

  random() {
    const others = this.host.tracks.filter((t) => t.id !== this.host.currentTrackId());
    const pick = others[Math.floor(Math.random() * others.length)];
    if (pick) this.host.selectTrack(pick.id);
    this.host.setKind(this.mode, 'single');
    if (this.mode === 'race') this.go();
    else this.show('board');
  }

  private show(step: SetupStep) {
    this.step = step;
    const t = TEXT[this.mode];
    const race = this.mode === 'race';
    document.querySelectorAll<HTMLElement>('#setup .setup-step').forEach((s) => s.classList.toggle('hidden', s.dataset.step !== step));
    const all = this.kind === 'all';
    let title = t.title;
    let note = '';
    if (step === 'kart') note = t.kartNote;
    else if (step === 'track') {
      title = 'Pick a track';
      if (race) note = 'You vs 3 AI karts, 3 laps.';
    }
    else {
      title = all ? t.all : (this.host.tracks.find((d) => d.id === this.host.currentTrackId())?.name ?? t.title);
      note = t.boardNotes[all ? 'all' : 'single'];
    }
    $('#setup-title').textContent = title;
    $('#setup-note').textContent = note;
    $('#setup-note').classList.toggle('hidden', !note);
    $('#setup .setup-race-only').classList.toggle('hidden', !race);
    $('#setup-all-name').textContent = t.all;
    $('#setup-all-note').textContent = t.allNote;
    this.syncTrack(this.host.currentTrackId());
    if (step === 'kart') this.preview.show(this.host.kartColor(), this.host.kartLook());
    else this.preview.hide();
    if (step === 'board') {
      // All tracks has its own board of totals only
      $('#setup .lb-tabs').classList.toggle('hidden', all);
      if (all) this.board = 'tt';
      this.syncTabs();
      this.host.showBoard();
    }
    if (this.isOpen) this.focusStep();
  }

  private focusStep() {
    const step = $(`#setup [data-step="${this.step}"]`);
    const target = this.step === 'track'
      ? step.querySelector<HTMLElement>('.track-card.current') ?? step.querySelector<HTMLElement>('.track-card')
      : step.querySelector<HTMLElement>('.btn.primary');
    target?.focus({ preventScroll: true });
    $('#setup .panel').scrollTop = 0;
  }
}
