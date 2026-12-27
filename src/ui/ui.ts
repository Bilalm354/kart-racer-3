import { RAMPAGE } from '../sim/rampage';
import { medalFor, type Medal } from '../rampage/rampageView';
import { trophyIcon } from './trophies';
import type { RampageHud } from '../rampage/rampageGlue';
import { formatTime } from '../services/storage';
import type { ScoreEntry } from '../services/leaderboard';
import { KART_COLORS } from '../render/kartModel';
import { TrackPath } from '../track/trackPath';
import type { TrackDef } from '../track/tracks';
import type { SoundGroup } from '../audio/sound';
import type { SteerMode } from '../core/input';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type ScreenId = 'loading' | 'title' | 'how' | 'setup' | 'pause' | 'settings' | 'results' | 'challenge' | 'live' | 'garage' | 'install' | 'name-entry' | 'climb' | 'none';

/** How the results ask for the board name: see UI.offerBoard. */
export type Naming = 'ask' | 'link' | 'named' | 'bot';

export interface GapInfo {
  name: string;
  color: number;
  /** seconds */
  s: number;
}

const SCREENS: ScreenId[] = ['loading', 'title', 'how', 'setup', 'pause', 'settings', 'results', 'challenge', 'live', 'garage', 'install', 'name-entry', 'climb'];
/** later ones open on top of earlier ones (Settings over Pause, How to play over Settings) */
const DIALOGS: ScreenId[] = ['setup', 'pause', 'results', 'challenge', 'live', 'garage', 'settings', 'how', 'install', 'name-entry', 'climb'];

const SOUND_GROUPS: { key: SoundGroup; label: string }[] = [
  { key: 'music', label: 'Music' },
  { key: 'engine', label: 'Engine' },
  { key: 'effects', label: 'Effects' },
];
const KART_COLOR_NAMES = ['Red', 'Blue', 'Green', 'Purple', 'Orange', 'Pink', 'Navy', 'Lime', 'Teal', 'White'];
/** Leaderboard row tags: where the run was set. */
/** A Rampage board row's points: "31 pts", "1 pt". */
const pointsShort = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`;

const MODE_TAGS = { tt: 'TT', bots: 'CPU', online: 'Online', rampage: 'Rampage' } as const;
const MODE_NAMES = { tt: 'Time Trial', bots: 'Race against the bots', online: 'Online race', rampage: 'Rampage' } as const;

/**
 * ARIA radio group keyboard support: arrow keys (and Home/End) move the
 * choice and focus, and only the chosen option is in the Tab order.
 */
export function wireRadioGroup(root: HTMLElement) {
  root.addEventListener('keydown', (e) => {
    const radios = [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
    const i = radios.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    const n = radios.length;
    const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const target = radios[(next + n) % n]!;
    target.click();
    target.focus();
  });
  // after the option's own click handler has updated aria-checked
  root.addEventListener('click', () => syncRovingTabindex(root));
  syncRovingTabindex(root);
}

export function syncRovingTabindex(root: HTMLElement) {
  const radios = [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
  const checked = radios.find((r) => r.getAttribute('aria-checked') === 'true') ?? radios[0];
  for (const r of radios) r.tabIndex = r === checked ? 0 : -1;
}

/** Thin layer over the DOM in index.html: screens, HUD and callouts. */
export class UI {
  private calloutTimer = 0;
  private toastTimer = 0;
  private lastHud = { lap: '', time: '', speed: '', best: '', drift: -1 };

  readonly hud = $('#hud');
  readonly touch = $('#touch');
  readonly hint = $('#hint');

  /** element that had focus before each open dialog, to give it back on close */
  private returnFocus = new Map<ScreenId, HTMLElement | null>();

  show(id: ScreenId) {
    const wasOpen = SCREENS.filter((s) => !$(`#${s}`).classList.contains('hidden'));
    // the results refresh as rivals finish: leave the focus (someone typing their name) and any dialog on top alone
    if (id === 'results' && wasOpen.includes('results')) return;
    for (const s of SCREENS) $(`#${s}`).classList.toggle('hidden', s !== id);
    document.body.classList.toggle('on-title', id === 'title');
    for (const s of wasOpen) if (s !== id) this.returnFocus.delete(s);
    this.syncInert();
    if (DIALOGS.includes(id)) this.focusDialog(id);
    else if (id === 'title' && !wasOpen.includes('loading') && !document.body.classList.contains('is-touch')) {
      // back from a race, keyboard users land on the main menu instead of <body>
      // (not on first load: a focus ring there would greet every mouse user)
      if (!(document.activeElement instanceof HTMLElement) || document.activeElement === document.body) {
        $('#title [data-action="quick"]').focus({ preventScroll: true });
      }
    }
  }

  /** Show a modal on top of whatever screen is current. */
  overlay(id: ScreenId, visible: boolean) {
    const el = $(`#${id}`);
    const wasVisible = !el.classList.contains('hidden');
    el.classList.toggle('hidden', !visible);
    this.syncInert();
    if (visible && !wasVisible) {
      this.returnFocus.set(id, document.activeElement instanceof HTMLElement ? document.activeElement : null);
      this.focusDialog(id);
    } else if (!visible && wasVisible) {
      const back = this.returnFocus.get(id);
      this.returnFocus.delete(id);
      if (back?.isConnected && back.offsetParent !== null) back.focus({ preventScroll: true });
    }
  }

  /** The open dialog on top, if any. */
  topDialog(): ScreenId | null {
    return [...DIALOGS].reverse().find((d) => !$(`#${d}`).classList.contains('hidden')) ?? null;
  }

  /** While a dialog is open, everything behind it is inert: no focus, no clicks, hidden from screen readers. */
  private syncInert() {
    const top = this.topDialog();
    for (const child of $('#app').children) {
      (child as HTMLElement).inert = top !== null && child.id !== top;
    }
  }

  private focusDialog(id: ScreenId) {
    const el = $(`#${id}`);
    // the first visible button (a dialog can have hidden sections)
    const shown = (b: HTMLElement) => b.offsetParent !== null;
    const first = [...el.querySelectorAll<HTMLElement>('.btn.primary')].find(shown) ?? [...el.querySelectorAll<HTMLElement>('.btn')].find(shown);
    first?.focus({ preventScroll: true });
  }

  setReducedMotion(on: boolean) {
    document.body.classList.toggle('reduce-motion', on);
  }

  setLoadingText(t: string) {
    $('#loading-text').textContent = t;
  }

  setRacing(visible: boolean, touch: boolean) {
    this.hud.classList.toggle('hidden', !visible);
    this.touch.classList.toggle('hidden', !(visible && touch));
  }

  /** Small line under the countdown about the rocket start (null hides it). */
  startHint(text: string | null) {
    const el = $('#start-hint');
    el.textContent = text ?? '';
    el.classList.toggle('hidden', !text);
  }

  private hintShown: boolean | null = null;
  /** The key guide folds to one line once the player has had a lap to read it. */
  compactHint(on: boolean) {
    this.hint.classList.toggle('compact', on);
  }

  showHint(v: boolean) {
    if (v === this.hintShown) return;
    this.hintShown = v;
    this.hint.classList.toggle('hidden', !v);
  }

  private lastBoost = -1;
  /** Active boost left, 0..1: a bar under the speedometer that drains. */
  setBoost(frac: number) {
    const f = Math.round(frac * 100);
    if (f === this.lastBoost) return;
    this.lastBoost = f;
    $('#boost-meter').classList.toggle('on', f > 0);
    $('#boost-fill').style.transform = `scaleX(${f / 100})`;
  }

  /** "Pip 0.8s" ahead and behind (race mode); null hides a line. */
  setGaps(ahead: GapInfo | null, behind: GapInfo | null) {
    const show = (sel: string, g: GapInfo | null, arrow: string) => {
      const el = $(sel);
      el.classList.toggle('hidden', !g);
      if (!g) return;
      el.style.setProperty('--kart', hex(KART_COLORS[g.color]?.body ?? 0xffffff));
      el.textContent = `${arrow} ${g.name} ${g.s.toFixed(1)}s`;
    };
    show('#hud-gaps .ahead', ahead, '▲');
    show('#hud-gaps .behind', behind, '▼');
  }

  updateHud(d: {
    lap: number; laps: number; raceMs: number; speedKmh: number;
    /** the time to beat: your PB total, or a challenge leader's / the creator's */
    targetMs: number | null; driftLevel: number;
    /** shown instead of the race time (Rampage: the time left) */
    clock?: string;
  }) {
    const set = (key: keyof typeof this.lastHud, sel: string, value: string) => {
      if (this.lastHud[key] !== value) {
        (this.lastHud[key] as string) = value;
        $(sel).textContent = value;
      }
    };
    set('lap', '#hud-lap', String(Math.min(d.lap, d.laps)));
    $('#hud-laps').textContent = String(d.laps);
    set('time', '#hud-time', d.clock ?? formatTime(d.raceMs));
    set('speed', '#hud-speed', String(Math.round(d.speedKmh)));
    set('best', '#hud-best', formatTime(d.targetMs));
    if (this.lastHud.drift !== d.driftLevel) {
      this.lastHud.drift = d.driftLevel;
      const meter = $('.drift-meter');
      meter.className = `drift-meter${d.driftLevel > 0 ? ` l${d.driftLevel}` : ''}`;
    }
  }

  callout(text: string, kind: 'big' | 'small' | 'warn' = 'big', ms = 900) {
    const el = $('#callout');
    el.textContent = text;
    // long callouts shrink to stay on one line across the screen
    el.style.setProperty('--len', String(Math.max(text.length, 6)));
    el.className = '';
    void el.offsetWidth; // restart the animation
    el.className = `pop ${kind === 'big' ? '' : kind === 'warn' ? 'small warn' : 'small'}`;
    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => {
      el.textContent = '';
      el.className = '';
    }, ms);
  }

  /** A persistent warning (cleared by passing null). */
  warn(text: string | null) {
    const el = $('#callout');
    if (text) {
      if (el.textContent !== text) {
        el.textContent = text;
        el.className = 'small warn';
      }
      window.clearTimeout(this.calloutTimer);
    } else if (el.classList.contains('warn') && !el.classList.contains('pop')) {
      el.textContent = '';
      el.className = '';
    }
  }

  private tdTimer = 0;
  /** Rampage's purple callouts (TAKEDOWN!, WALL TAKEDOWN!, then the streak: DOUBLE TAKEDOWN! ... UNSTOPPABLE!), apart from the race ones. */
  takedownCallout(text: string, ms = 1000) {
    const el = $('#td-callout');
    el.textContent = text;
    el.style.setProperty('--len', String(Math.max(text.length, 6)));
    el.className = '';
    void el.offsetWidth; // restart the animation
    el.className = 'pop';
    window.clearTimeout(this.tdTimer);
    this.tdTimer = window.setTimeout(() => {
      el.textContent = '';
      el.className = '';
    }, ms);
  }

  /** The Rampage HUD: time left instead of laps, points and chain instead of the place. */
  setRampageHud(on: boolean) {
    document.body.classList.toggle('rampage', on);
    this.lastScore = -1;
    this.lastChain = '-';
    this.lastTarget = '-';
    document.body.classList.remove('rampage-low', 'rampage-frenzy', 'rampage-overtime');
    $('#hud-points-label').textContent = 'POINTS';
    $('.hud-timeleft-label').textContent = 'TIME LEFT';
    $('#hud-timebar').style.transform = '';
    if (!on) this.takedownCallout('', 0);
  }

  private lastScore = -1;
  private lastChain = '';
  private lastTarget = '';
  /** The Rampage HUD each frame: points (they bump going up), the chain pill (faded as its window runs out), the clock, the frenzy and who to beat next. */
  setRampage(h: RampageHud) {
    if (h.score !== this.lastScore) {
      const up = this.lastScore >= 0 && h.score > this.lastScore;
      this.lastScore = h.score;
      $('#hud-score').textContent = String(h.score);
      const wrap = $('#hud-takedowns');
      wrap.classList.remove('bump');
      if (up) {
        void wrap.offsetWidth;
        wrap.classList.add('bump');
      }
    }
    const body = document.body.classList;
    $('#hud-timebar').style.transform = `scaleX(${h.fill.toFixed(3)})`;
    body.toggle('rampage-low', h.low);
    if (body.contains('rampage-frenzy') !== h.frenzy) {
      body.toggle('rampage-frenzy', h.frenzy);
      $('#hud-points-label').textContent = h.frenzy ? 'POINTS x2' : 'POINTS';
    }
    if (body.contains('rampage-overtime') !== h.overtime) {
      body.toggle('rampage-overtime', h.overtime);
      $('.hud-timeleft-label').textContent = h.overtime ? 'OVERTIME: KEEP WRECKING' : 'TIME LEFT';
    }
    const target = h.target ? `${h.target.name ?? 'Your best'} ${h.target.score}` : '';
    if (target !== this.lastTarget) {
      this.lastTarget = target;
      $('#hud-target').textContent = target;
      $('#hud-target').classList.toggle('hidden', !target);
    }
    const show = h.chain >= 2 && h.chainLeft > 0;
    const fading = h.chainLeft < 1.2;
    const key = show ? `${h.chain}:${fading}` : '';
    if (key === this.lastChain) return;
    this.lastChain = key;
    const pill = $('#hud-chain');
    // always takes its space, so the boosts below don't jump
    pill.classList.toggle('off', !show);
    if (show) pill.textContent = `x${h.chain} CHAIN`;
    pill.dataset.level = String(h.chain);
    pill.classList.toggle('fading', show && fading);
  }

  /** A takedown added time: a big green "+2 SEC" over the callout that flies up to the clock, which turns green ('' clears it). */
  timeBonus(text: string) {
    const el = $('#hud-bonus');
    const clock = $('#hud .hud-top-left');
    el.textContent = text;
    el.classList.remove('pop');
    clock.classList.remove('gain');
    if (!text) return;
    // a big callout (DOUBLE POINTS!, DOUBLE BOOST!) has that spot: start above it
    el.classList.toggle('up', $('#callout').textContent !== '');
    const from = el.offsetTop + el.offsetHeight / 2;
    const to = clock.getBoundingClientRect();
    el.style.setProperty('--fly', `${Math.round(to.bottom - from)}px`);
    void el.offsetWidth; // restart the animations
    el.classList.add('pop');
    clock.classList.add('gain');
  }

  /** Rampage results: "Time!", the points, medal, a personal best badge, how the run went. */
  showRampageResults(r: { score: number; takedowns: number; bestChain: number; seconds: number; walls: number; best: number | null; newBest: boolean; trackName: string }) {
    $('#results-title').textContent = 'Time!';
    this.setResultsSub(`Rampage · ${r.trackName}`);
    this.challengeFriend(false);
    this.showSeries(null);
    this.showGrandPrix(null);
    this.hideBoard();
    $('#results-podium').classList.add('hidden');
    $('#results-standings').classList.add('hidden');
    document.body.classList.remove('winner');
    $('#results-total').textContent = `${r.score} ${r.score === 1 ? 'point' : 'points'}`;
    $('#results-badge').textContent = 'New personal best!';
    $('#results-badge').classList.toggle('hidden', !r.newBest);
    const laps = $('#results-laps');
    laps.innerHTML = '';
    const { medal, next } = medalFor(r.score);
    const lines = [
      `${r.takedowns} ${r.takedowns === 1 ? 'kart' : 'karts'} wrecked in ${r.seconds} s${r.walls ? ` · ${r.walls} into walls` : ''}`,
      r.bestChain >= 2 ? `Best chain x${r.bestChain}` : `No chains yet: wreck the next within ${RAMPAGE.chainWindow} s`,
      ...(!r.newBest && r.best !== null ? [`Your best: ${r.best}`] : []),
    ];
    for (const t of lines) {
      const li = document.createElement('li');
      li.textContent = t;
      laps.appendChild(li);
    }
    this.resultButtons('Race again', false);
    // Race again leads (one more go), Share right under it; resultButtons hid the medal
    $('#results').classList.add('rampage-run');
    this.showMedal(medal, next ? `${next.need} more for ${next.medal}` : '');
    $('#results-again').classList.add('primary');
    $('#results-rampage-share').classList.toggle('hidden', r.takedowns === 0);
    this.show('results');
  }

  /** Results medal coin, label, and optional distance to the next medal. */
  showMedal(medal: Medal | null, nextText: string) {
    const box = $('#results-medal');
    box.classList.remove('hidden');
    box.dataset.medal = medal ?? 'none';
    $('#results-medal-name').textContent = medal ? `${medal[0]!.toUpperCase()}${medal.slice(1)}` : 'No medal yet';
    $('#results-medal-next').textContent = nextText;
  }

  toast(text: string, ms = 1600) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
  }

  boostVignette(on: boolean, level = 1) {
    const el = $('#boost-vignette');
    el.classList.toggle('on', on);
    el.dataset.level = String(level);
  }

  /** "1st", "2nd"... */
  static ordinal(n: number): string {
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
    return `${n}${suffix}`;
  }

  /** Race mode shows your position; a solo run, the time to beat (and splits against it). */
  setHudMode(race: boolean, count: number, bestLabel = 'PB') {
    this.setSplit(null);
    $('#hud-pos-wrap').classList.toggle('hidden', !race);
    $('#hud-gaps').classList.toggle('hidden', !race);
    $('#hud-best-wrap').classList.toggle('hidden', race);
    $('#hud-best-label').textContent = bestLabel;
    $('#hud-count').textContent = String(count);
  }

  /** "−0.42" (ahead, green) / "+1.10" (behind) against the run being chased, after each lap; null hides it. */
  setSplit(ms: number | null) {
    const el = $('#hud-split');
    el.classList.toggle('hidden', ms === null);
    if (ms === null) return;
    const ahead = ms < 0;
    el.textContent = `${ahead ? '−' : '+'}${(Math.abs(ms) / 1000).toFixed(2)}`;
    el.classList.toggle('ahead', ahead || ms === 0);
    el.setAttribute('aria-label', `${(Math.abs(ms) / 1000).toFixed(2)} seconds ${ahead ? 'ahead' : 'behind'}`);
  }

  private lastPlace = 0;
  setPlace(place: number) {
    if (place === this.lastPlace) return;
    const up = this.lastPlace !== 0 && place < this.lastPlace;
    this.lastPlace = place;
    const o = UI.ordinal(place);
    $('#hud-pos').textContent = String(place);
    $('#hud-pos-suffix').textContent = o.slice(String(place).length);
    const wrap = $('#hud-pos-wrap');
    wrap.classList.remove('bump');
    if (up) {
      void wrap.offsetWidth;
      wrap.classList.add('bump');
    }
  }

  resetPlace() {
    this.lastPlace = 0;
  }

  setDifficulty(d: string) {
    document.querySelectorAll<HTMLElement>('[data-difficulty]').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.difficulty === d)),
    );
    syncRovingTabindex($('[data-difficulty]').parentElement!);
  }

  setTitlePb(ms: number | null, medal: Medal | null = null) {
    $('#title-pb').textContent = ms !== null && medal ? `${formatTime(ms)} · ${medal}` : formatTime(ms);
    // no time yet: say nothing rather than show a row of dashes
    $('#setup .pb').classList.toggle('hidden', ms === null);
  }

  /** pressed = null for a button that cycles through values rather than switching on and off */
  setToggle(name: string, pressed: boolean | null, label?: string) {
    document.querySelectorAll<HTMLElement>(`[data-toggle="${name}"]`).forEach((el) => {
      if (pressed === null) el.removeAttribute('aria-pressed');
      else el.setAttribute('aria-pressed', String(pressed));
      if (label) el.textContent = label;
    });
  }

  buildKartPicker(selected: number, onPick: (i: number) => void) {
    const root = $('.kart-picker');
    root.innerHTML = '';
    KART_COLORS.forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', `${KART_COLOR_NAMES[i] ?? `Colour ${i + 1}`} kart`);
      b.setAttribute('aria-checked', String(i === selected));
      // half body, half trim
      b.style.background = `linear-gradient(90deg, ${hex(c.body)} 50%, ${hex(c.accent)} 50%)`;
      b.addEventListener('click', () => {
        root.querySelectorAll('.swatch').forEach((s, k) => s.setAttribute('aria-checked', String(k === i)));
        onPick(i);
      });
      root.appendChild(b);
    });
    syncRovingTabindex(root);
  }

  /** Track cards with a mini-map drawn from each track's own data. */
  buildTrackPicker(tracks: TrackDef[], selected: string, onPick: (id: string) => void, root = $('.track-picker'), dataKey = 'track') {
    root.innerHTML = '';
    tracks.forEach((t) => {
      const b = document.createElement('button');
      b.className = 'track-card';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(t.id === selected));
      b.dataset[dataKey] = t.id;
      b.style.setProperty('--ground', hex(t.palette.grass));
      b.innerHTML = `${miniMap(t)}<span></span>`;
      b.querySelector('span')!.textContent = t.name;
      b.addEventListener('click', () => {
        root.querySelectorAll('.track-card').forEach((c) => c.setAttribute('aria-checked', String(c === b)));
        onPick(t.id);
      });
      root.appendChild(b);
    });
    syncRovingTabindex(root);
  }

  /**
   * A board of 3-lap totals; a row from a Quick Race or online race is tagged
   * with its mode (`tags`: tag every row, Time Trials too, if any isn't one).
   * `highlight`: your row (name and its time on this board).
   * `ghosts` (Time Trial): a Ghost button on each time with a stored run, pressed on the one being raced.
   */
  /** Results board: a few ranked rows (not always in a run), yours highlighted, the others with their gap to you. */
  renderNeighbours(listSel: string, rows: { rank: number; entry: ScoreEntry; me: boolean }[], myMs: number) {
    const list = $(listSel);
    list.innerHTML = '';
    list.classList.add('ranked');
    // a Rampage board: points, and `myMs` is your score
    const points = rows.some((r) => r.entry.score !== undefined);
    const tags = !points && rows.some((r) => (r.entry.mode ?? 'tt') !== 'tt');
    let last = 0;
    for (const r of rows) {
      const li = document.createElement('li');
      li.dataset.rank = String(r.rank);
      if (r.rank > last + 1) li.classList.add('skip');
      last = r.rank;
      if (r.me) li.classList.add('me');
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = r.entry.name;
      li.appendChild(n);
      if (tags) {
        const mode = r.entry.mode ?? 'tt';
        const tag = document.createElement('span');
        tag.className = `tag ${mode}`;
        tag.textContent = MODE_TAGS[mode];
        tag.title = MODE_NAMES[mode];
        li.appendChild(tag);
      }
      if (!r.me) {
        const d = points ? (r.entry.score ?? 0) - myMs : r.entry.totalMs - myMs;
        const gap = document.createElement('span');
        gap.className = 'gap';
        gap.textContent = `${d < 0 ? '−' : '+'}${points ? Math.abs(d) : (Math.abs(d) / 1000).toFixed(3)}`;
        li.appendChild(gap);
      }
      const t = document.createElement('span');
      t.textContent = points ? pointsShort(r.entry.score ?? 0) : formatTime(r.entry.totalMs);
      li.appendChild(t);
      list.appendChild(li);
    }
  }

  renderLeaderboard(
    listSel: string,
    entries: ScoreEntry[],
    highlight?: { name: string; ms: number },
    ghosts?: { picked: number | null; onPick: (e: ScoreEntry) => void },
    empty = 'No times yet. Be the first!',
  ) {
    const list = $(listSel);
    list.innerHTML = '';
    list.classList.remove('ranked');
    if (!entries.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = empty;
      list.appendChild(li);
      return;
    }
    // a Rampage board: points instead of times, no mode tags
    const points = entries.some((e) => e.score !== undefined);
    const tags = !points && entries.some((e) => (e.mode ?? 'tt') !== 'tt');
    for (const e of entries) {
      const li = document.createElement('li');
      const ms = e.totalMs;
      if (highlight && e.name.toLowerCase() === highlight.name.toLowerCase() && ms === highlight.ms) li.className = 'me';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = e.name;
      li.appendChild(n);
      if (tags) {
        const tag = document.createElement('span');
        const mode = e.mode ?? 'tt';
        tag.className = `tag ${mode}`;
        tag.textContent = MODE_TAGS[mode];
        tag.title = MODE_NAMES[mode];
        li.appendChild(tag);
      }
      const t = document.createElement('span');
      t.textContent = points ? pointsShort(e.score ?? 0) : formatTime(ms);
      li.appendChild(t);
      if (ghosts && e.id !== undefined) {
        const g = document.createElement('button');
        g.className = 'ghost-pick';
        g.textContent = 'Ghost';
        g.setAttribute('aria-pressed', String(ghosts.picked === e.id));
        g.setAttribute('aria-label', `Race ${e.name}'s ghost`);
        g.addEventListener('click', () => ghosts.onPick(e));
        li.appendChild(g);
      }
      list.appendChild(li);
    }
  }

  /**
   * Results with a leaderboard. `naming`: 'ask' (unnamed, and this run goes on the board: the name box right
   * under the result), 'link' (unnamed otherwise: a small "Add your name"), 'named' ("Change name"),
   * 'bot' (?bot: the box submits the run).
   */
  offerBoard(naming: Naming) {
    $<HTMLInputElement>('#name-input').value = '';
    this.setNaming(naming);
    $('#board-status').textContent = '';
    $('#submit-status').textContent = '';
    $('#results-lb').innerHTML = '';
  }

  setNaming(naming: Naming) {
    const box = naming === 'ask' || naming === 'bot';
    $('#submit-form').classList.toggle('hidden', !box);
    $('#submit-title').classList.toggle('hidden', naming === 'bot');
    $('#submit-form button').textContent = naming === 'bot' ? 'Submit time' : 'Save';
    $('#board-rename').classList.toggle('hidden', box);
    $('#board-rename').textContent = naming === 'link' ? 'Add your name' : 'Change name';
  }

  /** Something on the results needs a name: show the box and put the cursor in it. */
  askName() {
    if ($('#submit-form').classList.contains('hidden')) this.setNaming('ask');
    const input = $<HTMLInputElement>('#name-input');
    input.scrollIntoView({ block: 'nearest' });
    input.focus();
  }

  /** Results with nothing for the leaderboard (challenges, the creator's lap). */
  hideBoard() {
    $('#submit-form').classList.add('hidden');
    $('#board-rename').classList.add('hidden');
    $('#board-status').textContent = '';
    $('#results-lb').innerHTML = '';
  }

  /**
   * Race results: a podium for the top three, then everyone's time (or gap).
   */
  showRaceResults(standings: { name: string; color: number; timeMs: number | null; you: boolean; dnf?: boolean }[], lapTimes: number[]) {
    const you = standings.findIndex((r) => r.you);
    const place = you + 1;
    $('#results-title').textContent = place === 1 ? 'You win!' : `${UI.ordinal(place)} place`;
    this.setResultsSub(null);
    const podium = $('#results-podium');
    podium.innerHTML = '';
    podium.classList.remove('hidden');
    // 2nd, 1st, 3rd from left to right
    for (const i of [1, 0, 2]) {
      const r = standings[i];
      if (!r || r.dnf) continue;
      const col = document.createElement('div');
      col.className = `step p${i + 1}${r.you ? ' me' : ''}`;
      col.style.setProperty('--kart', hex(KART_COLORS[r.color]?.body ?? 0xffffff));
      col.innerHTML = '<div class="kart-dot"></div><div class="who"></div><div class="block"></div>';
      col.querySelector('.who')!.textContent = r.you ? 'You' : r.name;
      col.querySelector('.block')!.textContent = String(i + 1);
      podium.appendChild(col);
    }
    const list = $('#results-standings');
    list.innerHTML = '';
    list.classList.remove('hidden');
    const winner = standings[0]?.timeMs ?? 0;
    standings.forEach((r, i) => {
      const li = document.createElement('li');
      if (r.you) li.className = 'me';
      const dot = document.createElement('i');
      dot.style.background = hex(KART_COLORS[r.color]?.body ?? 0xffffff);
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = r.you && r.name !== 'You' ? `${r.name} (you)` : r.name;
      const t = document.createElement('span');
      t.textContent = r.dnf ? 'DNF' : r.timeMs === null ? 'racing…' : i === 0 ? formatTime(r.timeMs) : `+${((r.timeMs - winner) / 1000).toFixed(2)}s`;
      li.append(dot, n, t);
      list.appendChild(li);
    });
    $('#results-total').textContent = formatTime(standings[you]?.timeMs ?? null);
    this.challengeFriend(false);
    this.showSeries(null);
    $('#results-badge').classList.add('hidden');
    this.fillLaps(lapTimes);
    this.resultButtons('Race again', false);
    document.body.classList.toggle('winner', place === 1);
    this.show('results');
  }

  /** Time Trial results: Share (makes a challenge), highlighted after a personal best. */
  challengeFriend(show: boolean, highlight = false) {
    const b = $('#results-challenge');
    b.classList.toggle('hidden', !show);
    b.classList.toggle('primary', highlight);
  }

  /** A line under the results title ("Daily · 16 Dec", "Time Trial · Meadow Loop"); null hides it. */
  setResultsSub(text: string | null) {
    const sub = $('#results-sub');
    sub.textContent = text ?? '';
    sub.classList.toggle('hidden', text === null);
  }

  /** Time Trial All tracks under a track's results: each track's time so far and the total; null hides it. */
  showSeries(series: { title: string; rows: { name: string; ms: number | null; current: boolean }[]; totalMs: number; canSubmit: boolean } | null) {
    const box = $('#results-series');
    box.classList.toggle('hidden', series === null);
    if (!series) return;
    $('#results-series-title').textContent = series.title;
    const list = $('#results-series-list');
    list.innerHTML = '';
    for (const r of series.rows) {
      const li = document.createElement('li');
      if (r.current) li.className = 'me';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = r.name;
      const t = document.createElement('span');
      t.textContent = r.ms === null ? 'next' : formatTime(r.ms);
      li.append(n, t);
      list.appendChild(li);
    }
    $('#results-series-total').textContent = formatTime(series.totalMs);
    $('#series-submit').classList.toggle('hidden', !series.canSubmit);
    $('#series-status').textContent = '';
  }

  /** Grand Prix totals under a race's results; null hides them. */
  showGrandPrix(gp: { title: string; rows: { name: string; color: number; points: number; gained: number; you: boolean }[] } | null) {
    const box = $('#results-gp');
    box.classList.toggle('hidden', gp === null);
    if (!gp) return;
    // two eight-row tables would bury the points: the podium and your place already say how the race went
    if (gp.rows.length > 4) $('#results-standings').classList.add('hidden');
    $('#results-gp-title').textContent = gp.title;
    const list = $('#results-gp-list');
    list.innerHTML = '';
    for (const r of gp.rows) {
      const li = document.createElement('li');
      if (r.you) li.className = 'me';
      const dot = document.createElement('i');
      dot.style.background = hex(KART_COLORS[r.color]?.body ?? 0xffffff);
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = r.you ? 'You' : r.name;
      const t = document.createElement('span');
      t.className = 'pts';
      t.textContent = `${r.points} pts`;
      if (r.gained) {
        const g = document.createElement('span');
        g.className = 'gain';
        g.textContent = `+${r.gained}`;
        t.appendChild(g);
      }
      li.append(dot, n, t);
      list.appendChild(li);
    }
  }

  /** A finished cup: its title, which level, and the trophy (null: outside the top three). After resultButtons, which hides it. */
  showCupResult(r: { title: string; sub: string; trophy: Medal | null }) {
    $('#results-title').textContent = r.title;
    this.setResultsSub(r.sub);
    // the points decide it now: the last race's podium would say something else
    $('#results-podium').classList.add('hidden');
    const box = $('#results-trophy');
    box.classList.toggle('hidden', !r.trophy);
    box.innerHTML = `${trophyIcon(r.trophy)}<b></b>`;
    box.querySelector('b')!.textContent = r.trophy ? `${r.trophy[0]!.toUpperCase()}${r.trophy.slice(1)} trophy` : '';
  }

  /** The run's splits: each lap's time, in order. */
  private fillLaps(lapTimes: number[]) {
    const laps = $('#results-laps');
    laps.innerHTML = '';
    // one lap: its time is the total above
    if (lapTimes.length < 2) return;
    // side by side in one row (style.css `.laps li.lap`)
    lapTimes.forEach((ms, i) => {
      const li = document.createElement('li');
      li.className = 'lap';
      const name = document.createElement('small');
      name.textContent = `Lap ${i + 1}`;
      li.append(name, ` ${formatTime(ms)}`);
      laps.appendChild(li);
    });
  }

  showResults(totalMs: number, lapTimes: number[], newPb: boolean) {
    $('#results-title').textContent = 'Finished!';
    this.setResultsSub(null);
    this.challengeFriend(false);
    this.showSeries(null);
    $('#results-podium').classList.add('hidden');
    $('#results-standings').classList.add('hidden');
    document.body.classList.remove('winner');
    $('#results-total').textContent = formatTime(totalMs);
    $('#results-badge').textContent = 'New personal best!';
    $('#results-badge').classList.toggle('hidden', !newPb);
    this.fillLaps(lapTimes);
    this.resultButtons('Race again', false);
    this.show('results');
  }

  /**
   * "Race again" (null hides it, for a closed challenge), whether
   * Share shows, and "Challenge <creator>" after racing the creator (null hides it).
   */
  resultButtons(again: string | null, share: boolean, challengeCreator: string | null = null, changeTrack = false) {
    $('#results-live-lobby').classList.toggle('hidden', !changeTrack);
    const btn = $('#results-again');
    btn.classList.toggle('hidden', again === null);
    if (again !== null) btn.textContent = again;
    btn.classList.toggle('primary', challengeCreator === null);
    $('#results-share').classList.toggle('hidden', !share);
    $('#results-daily-share').classList.add('hidden');
    $('#results-daily-share').classList.remove('primary');
    $('#results-rampage-share').classList.add('hidden');
    $('#results-medal').classList.add('hidden');
    $('#results-trophy').classList.add('hidden');
    $('#results').classList.remove('rampage-run', 'school-run');
    for (const id of ['#school-watch', '#school-next', '#school-list']) $(id).classList.add('hidden');
    $('#school-list').classList.remove('primary');
    $('#results-push').classList.add('hidden');
    $('#push-note').classList.add('hidden');
    const cr = $('#results-creator');
    cr.classList.toggle('hidden', challengeCreator === null);
    if (challengeCreator !== null) cr.textContent = challengeCreator;
  }

  /** "You  1:31.204" / "Bilal  1:30.902": a run against the creator's, the faster highlighted. */
  fillVersus(sel: string, rows: { label: string; ms: number | null; you?: boolean }[]) {
    const list = $(sel);
    list.innerHTML = '';
    const times = rows.map((r) => r.ms).filter((m): m is number => m !== null);
    const best = Math.min(...times);
    for (const r of rows) {
      const li = document.createElement('li');
      li.textContent = `${r.label}  ${formatTime(r.ms)}`;
      if (r.ms === best && times.length > 1) li.className = 'best';
      if (r.you) li.setAttribute('aria-current', 'true');
      list.appendChild(li);
    }
  }

  /**
   * A finished challenge attempt: the total, this device's attempts so far, and
   * (once the server has checked the run) the board. Status says what's happening.
   */
  showChallengeResults(title: string, totalMs: number, mine: number[], status: string) {
    $('#results-title').textContent = title;
    this.setResultsSub(null);
    this.challengeFriend(false);
    this.showSeries(null);
    $('#results-podium').classList.add('hidden');
    $('#results-standings').classList.add('hidden');
    document.body.classList.remove('winner');
    $('#results-total').textContent = formatTime(totalMs);
    $('#results-badge').classList.add('hidden');
    this.fillAttempts('#results-laps', mine, totalMs);
    this.hideBoard();
    $('#submit-status').textContent = status;
    this.resultButtons(null, false);
    this.show('results');
  }

  /** "Try 4  1:31.204" for this device's latest tries (the best always shown), best highlighted. */
  fillAttempts(sel: string, mine: number[], current?: number, max = 5) {
    const list = $(sel);
    list.innerHTML = '';
    const best = Math.min(...mine);
    const bestAt = mine.indexOf(best);
    mine.forEach((ms, i) => {
      if (i < mine.length - max && i !== bestAt) return;
      const li = document.createElement('li');
      li.textContent = `Try ${i + 1}  ${formatTime(ms)}`;
      if (ms === best && mine.length > 1) li.className = 'best';
      if (ms === current && i === mine.length - 1) li.setAttribute('aria-current', 'true');
      list.appendChild(li);
    });
  }

  /** A challenge board: rank, name, tries, best 3-lap total (yours highlighted). */
  renderChallengeBoard(sel: string, board: { name: string; totalMs: number; tries: number; you: boolean }[], max = 10) {
    const list = $(sel);
    list.innerHTML = '';
    list.classList.remove('ranked');
    if (!board.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No times yet. Set the first!';
      list.appendChild(li);
      return;
    }
    const mine = board.findIndex((r) => r.you);
    let shown = -1;
    board.forEach((r, i) => {
      // the top ones, plus your own row wherever it is
      if (i >= max && i !== mine) return;
      const li = document.createElement('li');
      if (r.you) li.className = 'me';
      // the rank number skips the rows left out
      if (i - shown > 1) li.style.counterIncrement = `rank ${i - shown}`;
      shown = i;
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = r.you ? `${r.name} (you)` : r.name;
      const tries = document.createElement('span');
      tries.className = 'tries';
      tries.textContent = `×${r.tries}`;
      tries.setAttribute('aria-label', `${r.tries} ${r.tries === 1 ? 'try' : 'tries'}`);
      const t = document.createElement('span');
      t.textContent = formatTime(r.totalMs);
      li.append(n, tries, t);
      list.appendChild(li);
    });
  }

  /**
   * Volume sliders (Music / Engine / Effects) in every .sound-settings box
   * (the pause menu and the settings panel), kept in step with each other.
   */
  buildSoundSettings(volumes: Record<SoundGroup, number>, onChange: (group: SoundGroup, v: number) => void) {
    document.querySelectorAll<HTMLElement>('.sound-settings').forEach((root, n) => {
      root.innerHTML = '';
      for (const { key, label } of SOUND_GROUPS) {
        const row = document.createElement('label');
        row.className = 'slider-row';
        const name = document.createElement('span');
        name.textContent = label;
        const input = document.createElement('input');
        input.type = 'range';
        input.min = '0';
        input.max = '100';
        input.step = '5';
        input.value = String(Math.round(volumes[key] * 100));
        input.dataset.volume = key;
        input.id = `vol-${key}-${n}`;
        input.addEventListener('input', () => {
          const v = Number(input.value) / 100;
          document.querySelectorAll<HTMLInputElement>(`[data-volume="${key}"]`).forEach((o) => {
            if (o !== input) o.value = input.value;
          });
          onChange(key, v);
        });
        row.append(name, input);
        root.appendChild(row);
      }
    });
  }

  /** Every mute button (HUD, title, pause) shows the same state. */
  setMuted(muted: boolean) {
    document.querySelectorAll<HTMLElement>('[data-action="mute"]').forEach((el) => {
      // One name, one state each: the icon button is "Mute", pressed while
      // muted; the chip says "Sound on/off" in its text and needs no more.
      if (el.classList.contains('chip')) el.textContent = muted ? 'Sound off' : 'Sound on';
      else el.setAttribute('aria-pressed', String(muted));
    });
    document.body.classList.toggle('muted', muted);
  }

  setSteerSettings(mode: SteerMode) {
    document.querySelectorAll<HTMLElement>('[data-steer-mode]').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.steerMode === mode)),
    );
    syncRovingTabindex($('[data-steer-mode]').parentElement!);
    $('#steer-note').textContent = {
      floating: 'Put your thumb anywhere on the left half: the stick appears under it.',
      fixed: 'The stick stays in the bottom-left corner. Drag its knob.',
    }[mode];
  }

  private lastCombo = '';
  /**
   * Boost combo on the BOOST button: while another tap would chain, it reads
   * X2 / X3 and pulses; `level` (1-3) colours it while that boost burns.
   */
  setCombo(next: number, level: number) {
    const key = `${next}:${level}`;
    if (key === this.lastCombo) return;
    this.lastCombo = key;
    const btn = $('[data-touch="item"]');
    btn.querySelector('.item-label')!.textContent = next > 1 ? `X${next}` : 'BOOST';
    btn.classList.toggle('chain', next > 1);
    btn.dataset.level = String(level);
    btn.setAttribute('aria-label', next > 1 ? `Tap again for a times ${next} boost` : 'Use boost');
    const hud = $('#hud-items');
    hud.dataset.next = next > 1 ? `X${next}` : '';
    hud.dataset.level = String(level);
  }

  private lastTip: string | null = '';
  /** A speech bubble on the BOOST button (and by the HUD boosts on desktop): TAP!, AGAIN!, or nothing. */
  setItemTip(text: string | null) {
    if (text === this.lastTip) return;
    this.lastTip = text;
    for (const el of document.querySelectorAll<HTMLElement>('.item-tip')) {
      el.textContent = text ?? '';
      el.classList.toggle('show', !!text);
    }
  }

  /** The first-race drift tip (null hides it); on touch the DRIFT button pulses too. */
  /** The coaching bubble (#drift-tip): the first-race drift tip or "Hold BRAKE to reverse"; `cue` pulses that button. */
  setDriftTip(text: string | null, cue: 'drift' | 'brake' | null = 'drift', high = false) {
    const el = $('#drift-tip');
    const on = text ? cue : null;
    if ((el.textContent || null) === text && el.classList.contains('hidden') === !text && el.dataset.cue === String(on)) return;
    el.classList.toggle('high', high);
    el.textContent = text ?? '';
    el.dataset.cue = String(on);
    el.classList.toggle('hidden', !text);
    $('[data-touch="drift"]').classList.toggle('drift-cue', on === 'drift');
    $('[data-touch="brake"]').classList.toggle('drift-cue', on === 'brake');
  }

  private lastKeys = '';
  /** Light the key guide's keys (the driving school's demo on a keyboard); null puts them out. */
  showKeys(h: { steer: number; drift: boolean; boost: boolean } | null) {
    const on = h ? [h.steer < -0.25 && '←', h.steer > 0.25 && '→', h.drift && 'Space', h.boost && 'Shift'].filter(Boolean) : [];
    const key = on.join();
    if (key === this.lastKeys) return;
    this.lastKeys = key;
    for (const k of this.hint.querySelectorAll('.keys kbd')) k.classList.toggle('lit', on.includes(k.textContent!));
  }

  /** Pulse the BOOST button during the countdown: press it on GO. */
  startCue(on: boolean) {
    $('[data-touch="item"]').classList.toggle('cue', on);
  }

  private lastItems = -1;
  /** Stored boosts: pips under the speedo and on the touch BOOST button. */
  setItems(n: number) {
    if (n === this.lastItems) return;
    const gained = n > this.lastItems && this.lastItems >= 0;
    this.lastItems = n;
    for (const el of [$('#hud-items'), $('[data-touch="item"]')]) {
      el.dataset.count = String(n);
      el.classList.toggle('empty', n === 0);
      if (gained) {
        el.classList.remove('gain');
        void el.offsetWidth;
        el.classList.add('gain');
      }
    }
  }

  /** What happened to this run's lap on the leaderboard. */
  setBoardStatus(text: string) {
    $('#board-status').textContent = text;
  }
}

/** A small SVG outline of a track (top-down, start marked). `bold`: a thicker road, for a long track drawn small. */
export function miniMap(def: TrackDef, bold = false): string {
  const path = new TrackPath(def, 6);
  const xs = path.samples.map((p) => -p.x);
  const zs = path.samples.map((p) => -p.z);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...zs) - Math.min(...zs);
  const size = Math.max(w, h);
  // centred in its square
  const minX = Math.min(...xs) - (size - w) / 2;
  const minZ = Math.min(...zs) - (size - h) / 2;
  const pad = size * 0.08;
  const d = xs.map((x, i) => `${i ? 'L' : 'M'}${(x - minX + pad).toFixed(1)},${(zs[i]! - minZ + pad).toFixed(1)}`).join('') + 'Z';
  const s = path.frameAt(def.startAt * path.length);
  const vb = size + pad * 2;
  return `<svg viewBox="0 0 ${vb.toFixed(0)} ${vb.toFixed(0)}" aria-hidden="true"><path d="${d}" fill="none" stroke="#2b2f3a" stroke-width="${(bold ? size / 11 : def.width * 1.1).toFixed(0)}" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${(size / 90).toFixed(1)}" stroke-dasharray="${(size / 30).toFixed(0)} ${(size / 30).toFixed(0)}"/><circle cx="${(-s.x - minX + pad).toFixed(1)}" cy="${(-s.z - minZ + pad).toFixed(1)}" r="${(bold ? size / 14 : def.width * 0.7).toFixed(0)}" fill="#ffd23f"${bold ? ` stroke="#2b2f3a" stroke-width="${(size / 60).toFixed(1)}"` : ''}/></svg>`;
}

export const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export { $ };
