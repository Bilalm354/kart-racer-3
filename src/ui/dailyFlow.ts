/**
 * The daily track in the game (docs/daily-track-plan.md): the Time Trial
 * board step's extras (◀ ▶ by the title, a swipe or ←/→ for another day; the day's map), and
 * the share card after a run. game.ts and
 * BoardFlow ask it; it never imports them.
 */
import { formatTime, loadPersonalBest } from '../services/storage';
import { dailyRule } from '../shared/dailyRules';
import { dailyArchive, dailyDate, dailyId, dailyLabel, dailyTrack, THEME_NAMES, todayUtc } from '../track/daily';
import { TrackPath } from '../track/trackPath';
import { dailyMedals, medalTargetText } from './dailyMedals';
import { $, miniMap } from './ui';

export interface DailyHost {
  selectTrack(id: string): void;
  /** refill the setup's board (a new day was picked) */
  showBoard(): void;
  toast(text: string, ms?: number): void;
  /** where this player's time ranks on the day's board (1-based), null if unknown */
  rank(trackId: string, totalMs: number): Promise<number | null>;
  /** "Ada" / "Ada and 2 others": who the last posted run passed, '' for nobody */
  passed(): string;
}

/** The link that opens a day's board. */
export const dailyLink = (date: string) => `${location.origin}/?daily=${date}`;

const dayName = (date: string) => (date === todayUtc() ? "today's Kart Racer track" : `the ${dailyLabel(date)} Kart Racer daily`);

/**
 * "I did today's Kart Racer track in 0:41.235 (#3). Think you can beat it? 🏁",
 * or, having just passed someone, "I just beat Ada on today's Kart Racer track: 0:41.235 (#3). ..."
 */
export function shareText(date: string, totalMs: number, rank: number | null, passed = ''): string {
  const place = rank ? ` (#${rank})` : '';
  return passed
    ? `I just beat ${passed} on ${dayName(date)}: ${formatTime(totalMs)}${place}. Think you can beat it? 🏁`
    : `I did ${dayName(date)} in ${formatTime(totalMs)}${place}. Think you can beat it? 🏁`;
}

/** The title alert's Share: "Ada just beat my 0:28.900 on today's Kart Racer track. Think you can beat us both? 🏁" */
export function beatenText(date: string, by: string, myMs: number): string {
  return `${by} just beat my ${formatTime(myMs)} on ${dayName(date)}. Think you can beat us both? 🏁`;
}

/** The share sheet where there is one, otherwise copy text and link. */
export async function shareOrCopy(title: string, text: string, url: string, toast: (text: string, ms?: number) => void) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch {
      // cancelled or refused: copy instead
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast('Copied! Paste it to a friend', 1800);
  } catch {
    toast(`${text} ${url}`, 4000);
  }
}

/** How far a finger must move sideways to change the day. */
const SWIPE_PX = 60;

/** "Today", "Yesterday", "3 days ago" (days newest first). */
export function dayAgo(index: number): string {
  return index <= 0 ? 'Today' : index === 1 ? 'Yesterday' : `${index} days ago`;
}

/** Up to `max` dots (oldest left) around `index` (newest first): which dot is lit, how many. */
export function dayDots(index: number, count: number, max = 7): { on: number; dots: number } {
  const dots = Math.min(count, max);
  const pos = count - 1 - index; // oldest = 0
  const start = Math.max(0, Math.min(pos - Math.floor(dots / 2), count - dots));
  return { on: pos - start, dots };
}

export class DailyFlow {
  private date = '';
  private drag: { id: number; x: number; y: number } | null = null;

  constructor(private readonly host: DailyHost) {
    document.querySelectorAll<HTMLButtonElement>('[data-day-step]').forEach((b) =>
      b.addEventListener('click', () => this.step(Number(b.dataset.dayStep))),
    );
    this.wireSwipe();
    // ←/→ on the board step change the day (not while an input or a radio group has the keys)
    window.addEventListener('keydown', (e) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !this.swipeOn()) return;
      if ((e.target as Element | null)?.closest?.('input, select, textarea, [role="radiogroup"], [role="radio"]')) return;
      e.preventDefault();
      this.step(e.key === 'ArrowLeft' ? -1 : 1);
    });
  }

  /** Is this track a daily? */
  static is(trackId: string): boolean {
    return dailyDate(trackId) !== null;
  }

  /** The daily board is up and can change day. */
  private swipeOn(): boolean {
    const setup = $('#setup');
    return setup.classList.contains('day-swipe') && !setup.classList.contains('hidden') && !$('#setup [data-step="board"]').classList.contains('hidden');
  }

  /** An older (-1) or newer (+1) day, up to today. */
  step(dir: number) {
    const days = dailyArchive(); // newest first
    const i = days.indexOf(this.date);
    const next = days[i - dir];
    if (i < 0 || !next) return;
    // the header first, so the tap answers at once; the track (a 3D rebuild) after it paints
    this.renderBoard(dailyId(next));
    $('#setup-title').textContent = `Daily · ${dailyLabel(next)}`;
    requestAnimationFrame(() =>
      window.setTimeout(() => {
        if (this.date !== next) return; // stepped on again meanwhile
        this.host.selectTrack(dailyId(next));
        this.host.showBoard();
      }, 0),
    );
  }

  /** A sideways swipe on the panel steps one day; it doesn't drag anything. */
  private wireSwipe() {
    const panel = $('#setup .panel');
    panel.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !this.swipeOn()) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (e.type === 'pointerup' && Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) this.step(dx > 0 ? -1 : 1);
    };
    panel.addEventListener('pointerup', end);
    panel.addEventListener('pointercancel', end);
  }

  /** The Time Trial board step: arrows by the title, the day and dots under it, the day's outline (hidden for other tracks). */
  renderBoard(trackId: string) {
    const date = dailyDate(trackId);
    $('#daily-extras').classList.toggle('hidden', !date);
    $('#setup').classList.toggle('day-swipe', !!date);
    if (!date) return;
    this.date = date;
    const days = dailyArchive();
    const i = Math.max(0, days.indexOf(date));
    $('#daily-day').textContent = dayAgo(i);
    const { on, dots } = dayDots(i, days.length);
    $('#daily-dots').innerHTML = Array.from({ length: dots }, (_, k) => `<i${k === on ? ' class="on"' : ''}></i>`).join('');
    $<HTMLButtonElement>('[data-day-step="-1"]').disabled = i >= days.length - 1;
    $<HTMLButtonElement>('[data-day-step="1"]').disabled = i <= 0;
    this.renderMap(date);
    this.renderMedals(date);
  }

  private mapDate = '';
  private readonly lengths = new Map<string, number>();

  /** The day's track length (m), cached so medal rows update without rebuilding the path. */
  private lengthOf(date: string): number {
    const hit = this.lengths.get(date);
    if (hit !== undefined) return hit;
    const len = new TrackPath(dailyTrack(date).def).length;
    this.lengths.set(date, len);
    return len;
  }

  /** The day's outline beside the picker: theme, length and corner count, so the run holds no surprises. */
  private renderMap(date: string) {
    if (date === this.mapDate) return;
    this.mapDate = date;
    const map = $('#daily-board-map');
    try {
      const t = dailyTrack(date);
      const metres = Math.round(this.lengthOf(date));
      const theme = t.def.theme ? `${THEME_NAMES[t.def.theme]} · ` : '';
      // no-break spaces inside each fact, so a narrow screen wraps only between them
      const facts = `${theme}${metres}\u00a0m · ${t.corners.length}\u00a0corners`;
      map.innerHTML = miniMap(t.def, true);
      map.setAttribute('aria-label', `Track map, ${facts}`);
      $('#daily-facts').textContent = facts;
    } catch {
      map.innerHTML = '';
      map.removeAttribute('aria-label');
      $('#daily-facts').textContent = '';
    }
  }

  /** Gold, Silver and Bronze target times for the day, ticked once this device's PB beats them. */
  private renderMedals(date: string) {
    const list = $('#daily-medals');
    try {
      const id = dailyId(date);
      const ruleset = dailyRule(id)?.ruleset ?? '';
      const pbMs = ruleset ? loadPersonalBest(id, ruleset).totalMs : null;
      const targets = [...dailyMedals(this.lengthOf(date))].reverse();
      list.innerHTML = targets
        .map((m) => {
          const won = pbMs !== null && pbMs <= m.ms;
          const label = `${m.medal[0]!.toUpperCase()}${m.medal.slice(1)}`;
          return `<li class="daily-medal${won ? ' won' : ''}" data-medal="${m.medal}"><i aria-hidden="true"></i><span class="daily-medal-name">${label}</span><span class="daily-medal-time">${medalTargetText(m.ms)}</span>${won ? '<span class="daily-medal-check" aria-label="earned">✓</span>' : ''}</li>`;
        })
        .join('');
    } catch {
      list.innerHTML = '';
    }
  }


  /** Results → Share: the time, the place and a link to the day. */
  async share(trackId: string, totalMs: number) {
    const date = dailyDate(trackId);
    if (!date) return;
    const rank = await this.host.rank(trackId, totalMs).catch(() => null);
    await shareOrCopy('Kart Racer 3 daily', shareText(date, totalMs, rank, this.host.passed()), dailyLink(date), this.host.toast.bind(this.host));
  }
}
