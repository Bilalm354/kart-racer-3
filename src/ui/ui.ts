import { formatTime } from '../services/storage';
import type { ScoreEntry } from '../services/leaderboard';
import { KART_COLORS } from '../render/kartModel';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export type ScreenId = 'loading' | 'title' | 'how' | 'leaderboard' | 'pause' | 'results' | 'none';

const SCREENS: ScreenId[] = ['loading', 'title', 'how', 'leaderboard', 'pause', 'results'];

/** Thin layer over the DOM in index.html: screens, HUD and callouts. */
export class UI {
  private calloutTimer = 0;
  private toastTimer = 0;
  private lastHud = { lap: '', time: '', lapTime: '', speed: '', best: '', drift: -1, progress: '' };

  readonly hud = $('#hud');
  readonly touch = $('#touch');
  readonly hint = $('#hint');

  show(id: ScreenId) {
    for (const s of SCREENS) $(`#${s}`).classList.toggle('hidden', s !== id);
    document.body.classList.toggle('on-title', id === 'title');
  }

  /** Show a modal on top of whatever screen is current. */
  overlay(id: ScreenId, visible: boolean) {
    $(`#${id}`).classList.toggle('hidden', !visible);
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

  setTitlePb(ms: number | null) {
    $('#title-pb').textContent = formatTime(ms);
  }

  setToggle(name: string, pressed: boolean, label?: string) {
    const el = $(`[data-toggle="${name}"]`);
    el.setAttribute('aria-pressed', String(pressed));
    if (label) el.textContent = label;
  }

  buildKartPicker(selected: number, onPick: (i: number) => void) {
    const root = $('.kart-picker');
    root.innerHTML = '';
    KART_COLORS.forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', `Kart colour ${i + 1}`);
      b.setAttribute('aria-checked', String(i === selected));
      b.style.background = `#${c.body.toString(16).padStart(6, '0')}`;
      b.addEventListener('click', () => {
        root.querySelectorAll('.swatch').forEach((s, k) => s.setAttribute('aria-checked', String(k === i)));
        onPick(i);
      });
      root.appendChild(b);
    });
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

  showResults(totalMs: number, lapTimes: number[], newPb: boolean, name: string) {
    $('#results-total').textContent = formatTime(totalMs);
    $('#results-badge').classList.toggle('hidden', !newPb);
    const best = Math.min(...lapTimes);
    const laps = $('#results-laps');
    laps.innerHTML = '';
    lapTimes.forEach((ms, i) => {
      const li = document.createElement('li');
      li.textContent = `Lap ${i + 1}  ${formatTime(ms)}`;
      if (ms === best) li.className = 'best';
      laps.appendChild(li);
    });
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

export { $ };
