/**
 * The title screen's "Ada beat your time on today's daily" card: shown when
 * the day's board holds a time ahead of yours that wasn't there when you last
 * posted or looked. Race back opens the day's board (its ghost rung is the
 * time just above yours); Share sends it to friends.
 */
import type { ScoreEntry } from '../services/leaderboard';
import { formatTime, load, loadPersonalBest, save } from '../services/storage';
import { dailyRule } from '../shared/dailyRules';
import { dailyId, dailyTrack, todayUtc } from '../track/daily';
import { TrackPath } from '../track/trackPath';
import { beatenText, dailyLink, shareOrCopy } from './dailyFlow';
import { dailyMedalFor } from './dailyMedals';
import { aheadOf, namesOf, newlyAhead } from './dailyRivals';
import { $, miniMap } from './ui';

export interface RivalAlertHost {
  top(trackId: string, ruleset: string, limit: number): Promise<ScoreEntry[]>;
  /** the setup's board step for a day */
  openDaily(date: string): void;
  toast(text: string, ms?: number): void;
  /** still on the title screen (the answer can come back after the player left it) */
  onTitle(): boolean;
}

/** don't ask the board more often than this (ms) */
const MIN_GAP = 60_000;

export class RivalAlert {
  private lastCheck = -Infinity;
  private mapDate = '';
  private mapLength = 0;
  private shown: { date: string; key: string; ahead: string[]; by: string; myMs: number } | null = null;

  constructor(private readonly host: RivalAlertHost) {
    $('#beaten [data-action="beaten-race"]').addEventListener('click', () => {
      const s = this.shown;
      this.dismiss();
      if (s) this.host.openDaily(s.date);
    });
    $('#beaten [data-action="beaten-share"]').addEventListener('click', () => {
      const s = this.shown;
      if (s) void shareOrCopy('Kart Racer 3 daily', beatenText(s.date, s.by, s.myMs), dailyLink(s.date), this.host.toast);
    });
    $('#beaten [data-action="beaten-close"]').addEventListener('click', () => this.dismiss());
  }

  /** The title's Daily card: your best today (and its medal), once you have one. */
  private note(bestMs: number | null, lengthM: number) {
    if (bestMs === null) {
      $('#title-daily-note').textContent = 'A new track every day. Set the fastest lap.';
      return;
    }
    const medal = lengthM > 0 ? dailyMedalFor(bestMs, lengthM).medal : null;
    const tag = medal ? ` · ${medal}` : '';
    $('#title-daily-note').textContent =
      medal === 'gold'
        ? `Your best today: ${formatTime(bestMs)}${tag}.`
        : `Your best today: ${formatTime(bestMs)}${tag}. Can you go faster?`;
  }

  /** Today's track length (m), cached alongside the map date. */
  private lengthOf(date: string): number {
    if (date === this.mapDate && this.mapLength > 0) return this.mapLength;
    try {
      this.mapLength = new TrackPath(dailyTrack(date).def).length;
    } catch {
      this.mapLength = 0;
    }
    return this.mapLength;
  }

  /** The title's Daily card: today's track outline, so a friend sees it before tapping. */
  showMap(now = Date.now()) {
    const date = todayUtc(now);
    if (date === this.mapDate) return;
    this.mapDate = date;
    this.mapLength = 0;
    try {
      const def = dailyTrack(date).def;
      this.mapLength = new TrackPath(def).length;
      $('#title-daily-map').innerHTML = miniMap(def, true);
    } catch {
      $('#title-daily-map').innerHTML = '';
    }
  }

  /** The title screen showed: look at today's board if you posted on it. */
  async check(now = Date.now()) {
    const date = todayUtc(now);
    const id = dailyId(date);
    const ruleset = dailyRule(id, now)?.ruleset;
    const posted = ruleset ? load<{ name: string; totalMs: number } | null>(`posted:${id}:${ruleset}`, null) : null;
    const pbMs = ruleset ? loadPersonalBest(id, ruleset).totalMs : null;
    const postedMs = posted && typeof posted.totalMs === 'number' ? posted.totalMs : null;
    const bestMs = pbMs !== null && postedMs !== null ? Math.min(pbMs, postedMs) : (pbMs ?? postedMs);
    this.note(bestMs, this.lengthOf(date));
    if (this.shown) return;
    if (now - this.lastCheck < MIN_GAP) return;
    if (!ruleset) return;
    const mine = posted;
    if (!mine || typeof mine.totalMs !== 'number') return;
    this.lastCheck = now;
    const key = `dailyahead:${id}:${ruleset}`;
    let top: ScoreEntry[];
    try {
      top = await this.host.top(id, ruleset, 50);
    } catch {
      return;
    }
    // an empty answer is the local fallback or an outage, not "everyone left"
    if (!top.length || !this.host.onTitle()) return;
    const fresh = newlyAhead(top, mine, load<string[]>(key, []));
    if (!fresh.length) return;
    const rank = top.filter((r) => r.totalMs < mine.totalMs && r.name.toLowerCase() !== mine.name.toLowerCase()).length + 1;
    const by = namesOf(fresh);
    this.shown = { date, key, ahead: aheadOf(top, mine), by, myMs: mine.totalMs };
    $('#beaten-text').textContent = `${by} beat your ${formatTime(mine.totalMs)} on today's daily. You're #${rank} now.`;
    $('#beaten').classList.remove('hidden');
  }

  /** Raced back, dismissed: these times are seen; hide the card. */
  dismiss() {
    if (this.shown) save(this.shown.key, this.shown.ahead);
    this.shown = null;
    $('#beaten').classList.add('hidden');
  }
}
