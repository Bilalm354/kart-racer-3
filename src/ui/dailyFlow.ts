/**
 * The daily track in the game (docs/daily-track-plan.md): the Time Trial
 * board step's extras (the day's map; swipe, ◀ ▶ or ←/→ for another day), and
 * the share card after a run. game.ts and
 * BoardFlow ask it; it never imports them.
 */
import { formatTime, load, save } from '../services/storage';
import { dailyArchive, dailyDate, dailyId, dailyLabel, dailyTrack, THEME_NAMES, todayUtc } from '../track/daily';
import { TrackPath } from '../track/trackPath';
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
/** Gap between the day's card and the ones peeking beside it. */
const PEEK_GAP = 10;
/** The first-visit nudge, shown once per player. */
const NUDGE_KEY = 'hint:daySwipe';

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
  private drag: { id: number; x: number; y: number; dx: number; sideways: boolean } | null = null;
  private swallowClick = false;
  private sliding = false;

  constructor(private readonly host: DailyHost) {
    document.querySelectorAll<HTMLButtonElement>('[data-day-step]').forEach((b) =>
      b.addEventListener('click', () => this.step(Number(b.dataset.dayStep))),
    );
    this.wireSwipe();
    window.addEventListener('resize', () => this.placePeeks());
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

  /** An older (-1) or newer (+1) day; slides the cards when it moves. */
  step(dir: number) {
    const days = dailyArchive(); // newest first
    const i = days.indexOf(this.date);
    const next = days[i - dir];
    if (i < 0 || !next || this.sliding) {
      this.settle();
      return;
    }
    const go = () => {
      this.host.selectTrack(dailyId(next));
      this.renderBoard(dailyId(next));
      this.host.showBoard();
      save(NUDGE_KEY, true);
    };
    if (document.body.classList.contains('reduce-motion')) {
      this.settle();
      go();
      return;
    }
    // the cards slide one place: older days come in from the left
    const panel = $('#setup .panel');
    const shift = (panel.offsetWidth + PEEK_GAP) * (dir < 0 ? 1 : -1);
    this.setSliding(true);
    this.move(shift, true);
    window.setTimeout(() => {
      go();
      this.move(-shift * 0.35, false);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        this.move(0, true);
        window.setTimeout(() => this.setSliding(false), 200);
      }));
    }, 180);
  }

  /** A slide is running (`data-sliding` on #setup lets e2e wait for it); input waits for it to end. */
  private setSliding(on: boolean) {
    this.sliding = on;
    const setup = $('#setup');
    if (on) setup.dataset.sliding = '';
    else {
      delete setup.dataset.sliding;
      setup.classList.remove('day-slide');
    }
  }

  /** Move the card and the peeks sideways, animated or with the finger. */
  private move(dx: number, animate: boolean) {
    const setup = $('#setup');
    setup.classList.toggle('day-slide', animate);
    const t = dx ? `translateX(${dx}px)` : '';
    for (const el of [$('#setup .panel'), ...document.querySelectorAll<HTMLElement>('#setup .day-peek')]) el.style.transform = t;
  }

  private settle() {
    if (this.sliding) return;
    this.move(0, true);
    window.setTimeout(() => {
      if (!this.sliding) $('#setup').classList.remove('day-slide');
    }, 200);
  }

  private wireSwipe() {
    const panel = $('#setup .panel');
    panel.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !this.swipeOn() || this.sliding || this.drag) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, sideways: false };
    });
    panel.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.sideways) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
          this.drag = null; // a scroll
          return;
        }
        if (Math.abs(dx) < 10) return;
        d.sideways = true;
        $('#setup').classList.remove('day-nudge');
        try {
          panel.setPointerCapture(e.pointerId);
        } catch {
          // a synthetic pointer: fine without capture
        }
      }
      // no card that way: it gives a little, then stops
      const days = dailyArchive();
      const i = days.indexOf(this.date);
      const blocked = dx > 0 ? i >= days.length - 1 : i <= 0;
      d.dx = blocked ? dx * 0.25 : dx;
      this.move(d.dx, false);
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      if (!d.sideways) return;
      this.swallowClick = true;
      window.setTimeout(() => (this.swallowClick = false), 0);
      if (e.type === 'pointerup' && Math.abs(d.dx) >= SWIPE_PX) this.step(d.dx > 0 ? -1 : 1);
      else this.settle();
    };
    panel.addEventListener('pointerup', end);
    panel.addEventListener('pointercancel', end);
    // a swipe that ends on a button is not a tap on it
    panel.addEventListener('click', (e) => {
      if (!this.swallowClick) return;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }

  /** The Time Trial board step: the day's card and the ones beside it (hidden for other tracks). */
  renderBoard(trackId: string) {
    const date = dailyDate(trackId);
    const setup = $('#setup');
    $('#daily-extras').classList.toggle('hidden', !date);
    setup.classList.toggle('day-swipe', !!date);
    if (!date) {
      setup.classList.remove('day-nudge');
      return;
    }
    this.date = date;
    const days = dailyArchive();
    const i = Math.max(0, days.indexOf(date));
    $('#daily-day').textContent = dayAgo(i);
    const { on, dots } = dayDots(i, days.length);
    $('#daily-dots').innerHTML = Array.from({ length: dots }, (_, k) => `<i${k === on ? ' class="on"' : ''}></i>`).join('');
    const older = i < days.length - 1;
    $<HTMLButtonElement>('[data-day-step="-1"]').disabled = !older;
    $<HTMLButtonElement>('[data-day-step="1"]').disabled = i <= 0;
    this.renderPeek('prev', older ? days[i + 1] : undefined);
    this.renderPeek('next', i > 0 ? days[i - 1] : undefined);
    this.renderMap(date);
    requestAnimationFrame(() => this.placePeeks());
    // once per player: the card nudges to show there's a day beside it
    if (older && !load(NUDGE_KEY, false) && !document.body.classList.contains('reduce-motion') && !setup.classList.contains('day-nudge')) {
      setup.classList.add('day-nudge');
      save(NUDGE_KEY, true);
      window.setTimeout(() => setup.classList.remove('day-nudge'), 2000);
    }
  }

  /** A card beside the day's: its date and outline, so it slides in looking like a day. */
  private renderPeek(side: 'prev' | 'next', date: string | undefined) {
    const el = $(`#setup .day-peek.${side}`);
    el.classList.toggle('on', !!date);
    if (!date || el.dataset.date === date) return;
    el.dataset.date = date;
    let map = '';
    try {
      map = miniMap(dailyTrack(date).def, true);
    } catch {
      // no outline: the date alone
    }
    el.innerHTML = `<b>Daily · ${dailyLabel(date)}</b>${map}`;
  }

  /** Line the peeking cards up beside the panel, a little shorter than it. */
  private placePeeks() {
    if (!$('#setup').classList.contains('day-swipe')) return;
    const panel = $('#setup .panel');
    const r = panel.getBoundingClientRect();
    if (!r.width) return;
    // the panel's place without any slide in progress
    const left = panel.offsetLeft;
    const top = panel.offsetTop;
    const inset = r.height * 0.06;
    for (const [sel, x] of [['prev', left - PEEK_GAP - r.width], ['next', left + r.width + PEEK_GAP]] as const) {
      const el = $(`#setup .day-peek.${sel}`);
      Object.assign(el.style, { left: `${x}px`, top: `${top + inset}px`, width: `${r.width}px`, height: `${r.height - inset * 2}px` });
    }
  }

  private mapDate = '';

  /** The day's outline beside the picker: theme, length and corner count, so the run holds no surprises. */
  private renderMap(date: string) {
    if (date === this.mapDate) return;
    this.mapDate = date;
    const map = $('#daily-board-map');
    try {
      const t = dailyTrack(date);
      const metres = Math.round(new TrackPath(t.def).length);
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


  /** Results → Share: the time, the place and a link to the day. */
  async share(trackId: string, totalMs: number) {
    const date = dailyDate(trackId);
    if (!date) return;
    const rank = await this.host.rank(trackId, totalMs).catch(() => null);
    await shareOrCopy('Kart Racer 3 daily', shareText(date, totalMs, rank, this.host.passed()), dailyLink(date), this.host.toast.bind(this.host));
  }
}
