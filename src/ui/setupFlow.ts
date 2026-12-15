import type { TrackDef } from '../track/tracks';
import type { BoardKind } from '../services/leaderboard';
import { UI, syncRovingTabindex, wireRadioGroup } from './ui';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type SetupMode = 'race' | 'timetrial';
/** Quick Race: one race or a Grand Prix. Time Trial: one track or all of them back to back. */
export type SetupKind = 'single' | 'all';

export interface SetupHost {
  tracks: TrackDef[];
  currentTrackId(): string;
  selectTrack(id: string): void;
  kind(mode: SetupMode): SetupKind;
  setKind(mode: SetupMode, kind: SetupKind): void;
  /** fill the setup screen's board for the selected track */
  showBoard(): void;
  start(mode: SetupMode, kind: SetupKind): void;
  click(): void;
}

const TEXT: Record<SetupMode, { title: string; single: string; all: string; notes: Record<SetupKind, string> }> = {
  race: {
    title: 'Quick Race',
    single: 'Single race',
    all: 'Grand Prix',
    notes: {
      single: 'You vs 3 AI karts, 3 laps.',
      all: 'Every track in turn. 10 points for a win, 7 for second, 5 for third, 3 for fourth.',
    },
  },
  timetrial: {
    title: 'Time Trial',
    single: 'One track',
    all: 'All tracks',
    notes: {
      single: 'Race your best lap\'s ghost and a time from the board, then post yours.',
      all: 'Every track back to back, one total time. Each track still counts for its own best.',
    },
  },
};

/**
 * The screen between the title's mode cards and the race: race type, track,
 * difficulty (Quick Race), kart colour and, for Time Trial, the leaderboard.
 * It remembers the last choices, so a returning player only taps GO.
 */
export class SetupFlow {
  mode: SetupMode = 'race';

  constructor(private readonly ui: UI, private readonly host: SetupHost) {
    const picker = $('#setup .track-picker');
    ui.buildTrackPicker(host.tracks, host.currentTrackId(), (id) => {
      host.click();
      host.selectTrack(id);
      host.showBoard();
    }, picker);
    document.querySelectorAll<HTMLElement>('#setup [data-kind]').forEach((b) =>
      b.addEventListener('click', () => {
        host.click();
        host.setKind(this.mode, b.dataset.kind === 'gp' ? 'all' : 'single');
        this.sync();
        host.showBoard();
      }),
    );
    const tabs = $('#setup .lb-tabs');
    tabs.querySelectorAll<HTMLElement>('[data-board]').forEach((b) =>
      b.addEventListener('click', () => {
        host.click();
        this.board = b.dataset.board === 'laps' ? 'laps' : 'tt';
        this.syncTabs();
        host.showBoard();
      }),
    );
    wireRadioGroup(tabs);
  }

  /** Which board shows: Time Trial opens on its own, Quick Race on Best laps. */
  board: BoardKind = 'tt';

  private syncTabs() {
    const tabs = $('#setup .lb-tabs');
    tabs.querySelectorAll<HTMLElement>('[data-board]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.board === this.board)));
    syncRovingTabindex(tabs);
    $('#lb-laps-note').classList.toggle('hidden', this.board !== 'laps');
  }

  open(mode: SetupMode) {
    this.mode = mode;
    this.board = mode === 'timetrial' ? 'tt' : 'laps';
    this.sync();
    this.ui.overlay('setup', true);
    this.host.showBoard();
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

  /** The selected track changed elsewhere (a challenge, Random). */
  syncTrack(id: string) {
    const picker = $('#setup .track-picker');
    picker.querySelectorAll<HTMLElement>('[data-track]').forEach((c) => c.setAttribute('aria-checked', String(c.dataset.track === id)));
    syncRovingTabindex(picker);
  }

  go() {
    this.close();
    this.host.start(this.mode, this.kind);
  }

  random() {
    const others = this.host.tracks.filter((t) => t.id !== this.host.currentTrackId());
    const pick = others[Math.floor(Math.random() * others.length)];
    if (pick) this.host.selectTrack(pick.id);
    this.close();
    this.host.start(this.mode, 'single');
  }

  private sync() {
    const t = TEXT[this.mode];
    const kind = this.kind;
    const race = this.mode === 'race';
    $('#setup-title').textContent = t.title;
    const group = $('#setup .setup-kind');
    const [single, all] = [...group.querySelectorAll<HTMLElement>('[data-kind]')];
    single!.textContent = t.single;
    all!.textContent = t.all;
    single!.setAttribute('aria-checked', String(kind === 'single'));
    all!.setAttribute('aria-checked', String(kind === 'all'));
    syncRovingTabindex(group);
    $('#setup-note').textContent = t.notes[kind];
    // a Grand Prix runs every track, so there's no track to pick
    $('#setup .setup-tracks-wrap').classList.toggle('hidden', kind === 'all');
    $('#setup [data-action="random-track"]').classList.toggle('hidden', kind === 'all');
    $('#setup .setup-race-only').classList.toggle('hidden', !race);
    // a Grand Prix has no one track to show; All tracks shows its own board, totals only
    $('#setup .setup-board').classList.toggle('hidden', race && kind === 'all');
    $('#setup .lb-tabs').classList.toggle('hidden', !race && kind === 'all');
    if (!race && kind === 'all') this.board = 'tt';
    this.syncTabs();
  }
}
