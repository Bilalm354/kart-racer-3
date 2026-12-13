import { formatTime } from '../services/storage';
import type { ScoreEntry } from '../services/leaderboard';
import { KART_COLORS } from '../render/kartModel';
import { TrackPath } from '../track/trackPath';
import type { TrackDef } from '../track/tracks';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type ScreenId = 'loading' | 'title' | 'how' | 'leaderboard' | 'pause' | 'results' | 'none';

const SCREENS: ScreenId[] = ['loading', 'title', 'how', 'leaderboard', 'pause', 'results'];
const DIALOGS: ScreenId[] = ['how', 'leaderboard', 'pause', 'results'];
const KART_COLOR_NAMES = ['Red', 'Blue', 'Green', 'Purple'];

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
  private lastHud = { lap: '', time: '', lapTime: '', speed: '', best: '', drift: -1, progress: '' };

  readonly hud = $('#hud');
  readonly touch = $('#touch');
  readonly hint = $('#hint');

  /** element that had focus before each open dialog, to give it back on close */
  private returnFocus = new Map<ScreenId, HTMLElement | null>();

  show(id: ScreenId) {
    const wasOpen = SCREENS.filter((s) => !$(`#${s}`).classList.contains('hidden'));
    for (const s of SCREENS) $(`#${s}`).classList.toggle('hidden', s !== id);
    document.body.classList.toggle('on-title', id === 'title');
    for (const s of wasOpen) if (s !== id) this.returnFocus.delete(s);
    this.syncInert();
    if (DIALOGS.includes(id)) this.focusDialog(id);
    else if (id === 'title' && !wasOpen.includes('loading') && !document.body.classList.contains('is-touch')) {
      // back from a race, keyboard users land on the main menu instead of <body>
      // (not on first load: a focus ring there would greet every mouse user)
      if (!(document.activeElement instanceof HTMLElement) || document.activeElement === document.body) {
        $('#title [data-action="race"]').focus({ preventScroll: true });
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
    const first = el.querySelector<HTMLElement>('.btn.primary:not(.hidden), .btn:not(.hidden)');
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

  showHint(v: boolean) {
    this.hint.classList.toggle('hidden', !v);
  }

  updateHud(d: {
    lap: number; laps: number; raceMs: number; lapMs: number; speedKmh: number;
    bestLapMs: number | null; driftLevel: number; progress: number;
  }) {
    const set = (key: keyof typeof this.lastHud, sel: string, value: string) => {
      if (this.lastHud[key] !== value) {
        (this.lastHud[key] as string) = value;
        $(sel).textContent = value;
      }
    };
    set('lap', '#hud-lap', String(Math.min(d.lap, d.laps)));
    $('#hud-laps').textContent = String(d.laps);
    set('time', '#hud-time', formatTime(d.raceMs));
    set('lapTime', '#hud-laptime', formatTime(d.lapMs));
    set('speed', '#hud-speed', String(Math.round(d.speedKmh)));
    set('best', '#hud-best', formatTime(d.bestLapMs));
    if (this.lastHud.drift !== d.driftLevel) {
      this.lastHud.drift = d.driftLevel;
      const meter = $('.drift-meter');
      meter.className = `drift-meter${d.driftLevel > 0 ? ` l${d.driftLevel}` : ''}`;
    }
    const p = `${(d.progress * 100).toFixed(1)}%`;
    if (this.lastHud.progress !== p) {
      this.lastHud.progress = p;
      $('#hud-progress').style.width = p;
    }
  }

  callout(text: string, kind: 'big' | 'small' | 'warn' = 'big', ms = 900) {
    const el = $('#callout');
    el.textContent = text;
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

  toast(text: string, ms = 1600) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
  }

  boostVignette(on: boolean) {
    $('#boost-vignette').classList.toggle('on', on);
  }

  /** "1st", "2nd"... */
  static ordinal(n: number): string {
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
    return `${n}${suffix}`;
  }

  /** Race mode shows your position; time trial shows your best lap. */
  setHudMode(race: boolean, count: number) {
    $('#hud-pos-wrap').classList.toggle('hidden', !race);
    $('#hud-best-wrap').classList.toggle('hidden', race);
    $('#hud-count').textContent = String(count);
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
    syncRovingTabindex($('.segmented'));
  }

  setTitlePb(ms: number | null) {
    $('#title-pb').textContent = formatTime(ms);
  }

  /** pressed = null for a button that cycles through values rather than switching on and off */
  setToggle(name: string, pressed: boolean | null, label?: string) {
    const el = $(`[data-toggle="${name}"]`);
    if (pressed === null) el.removeAttribute('aria-pressed');
    else el.setAttribute('aria-pressed', String(pressed));
    if (label) el.textContent = label;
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
      b.style.background = hex(c.body);
      b.addEventListener('click', () => {
        root.querySelectorAll('.swatch').forEach((s, k) => s.setAttribute('aria-checked', String(k === i)));
        onPick(i);
      });
      root.appendChild(b);
    });
    syncRovingTabindex(root);
  }

  /** Track cards with a mini-map drawn from each track's own data. */
  buildTrackPicker(tracks: TrackDef[], selected: string, onPick: (id: string) => void) {
    const root = $('.track-picker');
    root.innerHTML = '';
    tracks.forEach((t) => {
      const b = document.createElement('button');
      b.className = 'track-card';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(t.id === selected));
      b.dataset.track = t.id;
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

  renderLeaderboard(listSel: string, entries: ScoreEntry[], highlight?: { name: string; totalMs: number }) {
    const list = $(listSel);
    list.innerHTML = '';
    if (!entries.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No times yet. Be the first!';
      list.appendChild(li);
      return;
    }
    for (const e of entries) {
      const li = document.createElement('li');
      if (highlight && e.name === highlight.name && e.totalMs === highlight.totalMs) li.className = 'me';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = e.name;
      const t = document.createElement('span');
      t.textContent = formatTime(e.totalMs);
      li.append(n, t);
      list.appendChild(li);
    }
  }

  /**
   * Race results: a podium for the top three, then everyone's time (or gap).
   */
  showRaceResults(standings: { name: string; color: number; timeMs: number | null; you: boolean }[], lapTimes: number[]) {
    const you = standings.findIndex((r) => r.you);
    const place = you + 1;
    $('#results-title').textContent = place === 1 ? 'You win!' : `${UI.ordinal(place)} place`;
    const podium = $('#results-podium');
    podium.innerHTML = '';
    podium.classList.remove('hidden');
    // 2nd, 1st, 3rd from left to right
    for (const i of [1, 0, 2]) {
      const r = standings[i];
      if (!r) continue;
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
      t.textContent = r.timeMs === null ? 'racing…' : i === 0 ? formatTime(r.timeMs) : `+${((r.timeMs - winner) / 1000).toFixed(2)}s`;
      li.append(dot, n, t);
      list.appendChild(li);
    });
    $('#results-total').textContent = formatTime(standings[you]?.timeMs ?? null);
    $('#results-badge').classList.add('hidden');
    this.fillLaps(lapTimes);
    $('#submit-form').classList.add('hidden');
    $('#submit-status').textContent = 'Leaderboard times come from Time Trial.';
    $('#results-lb').innerHTML = '';
    document.body.classList.toggle('winner', place === 1);
    this.show('results');
  }

  private fillLaps(lapTimes: number[]) {
    const best = Math.min(...lapTimes);
    const laps = $('#results-laps');
    laps.innerHTML = '';
    lapTimes.forEach((ms, i) => {
      const li = document.createElement('li');
      li.textContent = `Lap ${i + 1}  ${formatTime(ms)}`;
      if (ms === best) li.className = 'best';
      laps.appendChild(li);
    });
  }

  showResults(totalMs: number, lapTimes: number[], newPb: boolean, name: string) {
    $('#results-title').textContent = 'Finished!';
    $('#results-podium').classList.add('hidden');
    $('#results-standings').classList.add('hidden');
    document.body.classList.remove('winner');
    $('#results-total').textContent = formatTime(totalMs);
    $('#results-badge').classList.toggle('hidden', !newPb);
    this.fillLaps(lapTimes);
    $<HTMLInputElement>('#name-input').value = name;
    $('#submit-form').classList.remove('hidden');
    $('#submit-status').textContent = '';
    $('#results-lb').innerHTML = '';
    this.show('results');
  }

  setSubmitStatus(text: string, hideForm = false) {
    $('#submit-status').textContent = text;
    if (hideForm) $('#submit-form').classList.add('hidden');
  }
}

/** A small SVG outline of a track (top-down, start marked). */
function miniMap(def: TrackDef): string {
  const path = new TrackPath(def, 6);
  const xs = path.samples.map((p) => -p.x);
  const zs = path.samples.map((p) => -p.z);
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  const size = Math.max(Math.max(...xs) - minX, Math.max(...zs) - minZ);
  const pad = size * 0.08;
  const d = xs.map((x, i) => `${i ? 'L' : 'M'}${(x - minX + pad).toFixed(1)},${(zs[i]! - minZ + pad).toFixed(1)}`).join('') + 'Z';
  const s = path.frameAt(def.startAt * path.length);
  const vb = size + pad * 2;
  return `<svg viewBox="0 0 ${vb.toFixed(0)} ${vb.toFixed(0)}" aria-hidden="true"><path d="${d}" fill="none" stroke="#2b2f3a" stroke-width="${(def.width * 1.1).toFixed(0)}" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${(size / 90).toFixed(1)}" stroke-dasharray="${(size / 30).toFixed(0)} ${(size / 30).toFixed(0)}"/><circle cx="${(-s.x - minX + pad).toFixed(1)}" cy="${(-s.z - minZ + pad).toFixed(1)}" r="${(def.width * 0.7).toFixed(0)}" fill="#ffd23f"/></svg>`;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export { $ };
