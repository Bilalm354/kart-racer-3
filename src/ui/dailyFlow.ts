/**
 * The daily track in the game (docs/daily-track-plan.md): the Time Trial
 * board step's extras (the day's map and a day picker for the archive), the
 * and the share card after a run. game.ts and
 * BoardFlow ask it; it never imports them.
 */
import { formatTime } from '../services/storage';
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

export class DailyFlow {
  constructor(private readonly host: DailyHost) {
    $<HTMLSelectElement>('#daily-day').addEventListener('change', (e) => {
      const date = (e.target as HTMLSelectElement).value;
      this.host.selectTrack(dailyId(date));
      this.renderBoard(dailyId(date));
      this.host.showBoard();
    });
  }

  /** Is this track a daily? */
  static is(trackId: string): boolean {
    return dailyDate(trackId) !== null;
  }

  /** The Time Trial board step: the day picker (hidden for other tracks). */
  renderBoard(trackId: string) {
    const date = dailyDate(trackId);
    $('#daily-extras').classList.toggle('hidden', !date);
    if (!date) return;
    const select = $<HTMLSelectElement>('#daily-day');
    const days = dailyArchive();
    if (select.options.length !== days.length || select.options[0]?.value !== days[0]) {
      select.innerHTML = '';
      days.forEach((d, i) => select.add(new Option(i === 0 ? `Today, ${dailyLabel(d)}` : dailyLabel(d), d)));
    }
    select.value = date;
    this.renderMap(date);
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
