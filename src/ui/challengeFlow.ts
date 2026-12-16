/**
 * The Challenge dialog and everything around an attempt that isn't driving:
 * create (pick a track), join by code or link, "My challenges", the lobby
 * (board and time left), sharing, and sending a finished 3-lap run to the
 * server. Game (game.ts) only starts the race and reports the finish.
 */
import { normalizeCode } from '../shared/challengeRules';
import { cleanName } from '../shared/scoreRules';
import { TRACK_RULES } from '../shared/trackRules';
import {
  ChallengeClient, ChallengeError, leaderGhost, myChallenges, rememberChallenge, timeLeft, type ChallengeView,
} from '../services/challenges';
import type { GhostLap } from '../sim/ghost';
import type { Replay } from '../sim/replay';
import type { TrackDef } from '../track/tracks';
import { $, UI } from './ui';

export interface ChallengeHost {
  readonly tracks: TrackDef[];
  /** the track picked on the title screen */
  currentTrackId(): string;
  selectTrack(id: string): void;
  name(): string;
  setName(name: string): void;
  /** start a 3-lap attempt on the challenge's (already selected) track */
  race(): void;
  /** start a 3-lap run against the creator's ghost on the selected track */
  raceCreator(): void;
  toast(text: string): void;
  /** no challenge has this code: try it as a live race; `notFound` runs if there's none either */
  tryLive(code: string, notFound: () => void): void;
}

/** The rules this build plays a track under. */
const rulesetOf = (trackId: string) => TRACK_RULES[trackId]?.ruleset ?? 'dev';

export class ChallengeFlow {
  private readonly client = new ChallengeClient();
  /** the challenge being looked at or raced */
  view: ChallengeView | null = null;
  /** server clock minus ours */
  private clockSkew = 0;
  private createTrack: string;
  private busy = false;

  constructor(private readonly ui: UI, private readonly host: ChallengeHost) {
    this.createTrack = host.currentTrackId();
    ui.buildTrackPicker(host.tracks, this.createTrack, (id) => (this.createTrack = id), $('#challenge .ch-tracks'), 'chTrack');
    $('#ch-join').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeCode($<HTMLInputElement>('#ch-code').value);
      if (!code) {
        this.status('Codes are 4 letters, like KQXT');
        $('#ch-code').focus();
        return;
      }
      void this.openCode(code);
    });
    $('#ch-code').addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      el.value = el.value.toUpperCase().replace(/[^A-Z]/g, '');
    });
  }

  get active(): boolean {
    return this.view !== null;
  }

  /** the leader's ghost to race against, if any */
  get ghost(): GhostLap | null {
    return leaderGhost(this.view);
  }

  /** the leader's 3-lap total, the time to beat */
  get leaderTotalMs(): number | null {
    return this.view?.leader?.totalMs ?? null;
  }

  /** the track picked in the dialog */
  get pickedTrack(): string {
    return this.createTrack;
  }

  /** Show a challenge made elsewhere (Challenge the creator), with a note. */
  adopt(v: ChallengeView, note: string) {
    this.setView(v, true);
    this.ui.overlay('challenge', true);
    this.showLobby();
    this.status(note);
    $<HTMLElement>('#challenge [data-action="ch-share"]').focus({ preventScroll: true });
  }

  /** Dialog → Race the creator: needs a name (for the challenge after), then the creator's run. */
  async raceCreator(load: (trackId: string, status: (t: string) => void) => Promise<boolean>) {
    if (!this.takeName()) return;
    if (!(await load(this.createTrack, (t) => this.status(t)))) return;
    this.close();
    this.host.raceCreator();
  }

  /** Title screen → Challenge. */
  open() {
    this.view = null;
    this.showHome();
    this.ui.overlay('challenge', true);
  }

  close() {
    this.ui.overlay('challenge', false);
  }

  /**
   * From a ?c= link, the code box or My challenges. Codes look the same for
   * challenges and live races, so a code with no challenge is tried as a live race.
   */
  async openCode(code: string) {
    this.ui.overlay('challenge', true);
    this.status('Loading…');
    try {
      this.setView(await this.client.get(code), false);
      this.showLobby();
      this.status('');
    } catch (e) {
      this.showHome();
      // not a challenge (or the challenge server can't say): maybe it's a live race
      const why = e instanceof ChallengeError && e.status === 404
        ? `No challenge or online race with code ${code}. Check it, or create one.`
        : message(e);
      this.status('Looking for an online race…');
      this.close();
      this.host.tryLive(code, () => {
        this.ui.overlay('challenge', true);
        this.showHome();
        this.status(why);
      });
    }
  }

  /** A code typed in the live race dialog that isn't a live race: open it as a challenge if it is one. */
  async find(code: string): Promise<boolean> {
    try {
      const v = await this.client.get(code);
      this.setView(v, false);
      this.showLobby();
      this.status('');
      this.ui.overlay('challenge', true);
      return true;
    } catch (e) {
      if (e instanceof ChallengeError && e.status === 404) return false;
      this.showHome();
      this.ui.overlay('challenge', true);
      this.status(message(e));
      return true;
    }
  }

  private setView(v: ChallengeView, created: boolean) {
    this.view = v;
    this.clockSkew = Date.parse(v.now) - Date.now();
    rememberChallenge(v, created);
    // show the challenge's track behind the dialog, ready to race
    if (this.host.tracks.some((t) => t.id === v.trackId)) this.host.selectTrack(v.trackId);
  }

  private nameInput() {
    return $<HTMLInputElement>('#ch-name');
  }

  /** The typed name, saved; or null (and a nudge) if there isn't one. */
  private takeName(): string | null {
    const name = cleanName(this.nameInput().value);
    if (!name) {
      this.status('Type your name first');
      this.nameInput().focus();
      return null;
    }
    this.nameInput().value = name;
    this.host.setName(name);
    return name;
  }

  private showView(which: 'home' | 'lobby') {
    document.querySelectorAll<HTMLElement>('#challenge .ch-view').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== which));
    $('#challenge [data-action="ch-back"]').classList.toggle('hidden', which === 'home');
    this.nameInput().value = this.host.name();
  }

  private showHome() {
    this.showView('home');
    $('#challenge-title').textContent = 'Challenge';
    const list = $('#ch-mine');
    list.innerHTML = '';
    const mine = myChallenges();
    if (!mine.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'None yet. Create one or join with a code.';
      list.appendChild(li);
    }
    for (const c of mine) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'ch-item';
      const track = this.host.tracks.find((t) => t.id === c.trackId)?.name ?? c.trackId;
      const left = Date.parse(c.expiresAt) - (Date.now() + this.clockSkew);
      b.innerHTML = '<b></b><span></span>';
      b.querySelector('b')!.textContent = c.code;
      b.querySelector('span')!.textContent = `${track} · ${c.created ? 'yours' : `by ${c.creator}`} · ${timeLeft(left)}`;
      b.addEventListener('click', () => void this.openCode(c.code));
      li.appendChild(b);
      list.appendChild(li);
    }
  }

  /** Back from the lobby to the start. */
  back() {
    this.view = null;
    this.showHome();
    this.status('');
    $<HTMLElement>('#challenge [data-action="ch-create"]').focus({ preventScroll: true });
  }

  private showLobby() {
    const v = this.view;
    if (!v) return;
    this.showView('lobby');
    $('#challenge-title').textContent = `Challenge ${v.code}`;
    const track = this.host.tracks.find((t) => t.id === v.trackId)?.name ?? v.trackId;
    const left = Date.parse(v.expiresAt) - (Date.now() + this.clockSkew);
    $('#ch-meta').textContent = `${track} · by ${v.creator} · ${v.status === 'open' ? timeLeft(left) : 'closed'}`;
    this.ui.renderChallengeBoard('#ch-board', v.board);
    const race = $('#challenge [data-action="ch-race"]');
    const { canRace, note } = this.raceState();
    race.classList.toggle('hidden', !canRace && !this.needsReload());
    race.textContent = this.needsReload() ? 'Reload' : v.mine.length ? 'Race again' : 'Race';
    $('#ch-left').textContent = note;
  }

  /** this build runs different rules from the server's: reloading fetches the new game */
  private needsReload(): boolean {
    const v = this.view;
    return !!v && v.current !== null && rulesetOf(v.trackId) !== v.current;
  }

  private raceState(): { canRace: boolean; note: string } {
    const v = this.view;
    if (!v) return { canRace: false, note: '' };
    if (this.needsReload()) return { canRace: false, note: 'The game was updated. Reload to race this challenge.' };
    if (v.status === 'stale') return { canRace: false, note: 'This challenge used older rules, so it is closed. Start a new one!' };
    if (v.status === 'expired') return { canRace: false, note: 'This challenge has closed.' };
    const best = v.mine.length ? `Your best: ${fmt(Math.min(...v.mine))} (${v.mine.length} ${v.mine.length === 1 ? 'try' : 'tries'}). ` : '';
    const goal = v.leader ? `To beat: ${fmt(v.leader.totalMs)} by ${v.leader.name}.` : 'No times yet: set the target!';
    return { canRace: true, note: `${best}${goal}` };
  }

  async create() {
    if (this.busy) return;
    const name = this.takeName();
    if (!name) return;
    this.busy = true;
    this.status('Creating…');
    try {
      this.setView(await this.client.create(this.createTrack, rulesetOf(this.createTrack), name), true);
      this.showLobby();
      this.status(`Created! Send ${this.view!.code} to your friends, then set your time.`);
      $<HTMLElement>('#challenge [data-action="ch-race"]').focus({ preventScroll: true });
    } catch (e) {
      this.status(message(e));
    } finally {
      this.busy = false;
    }
  }

  /**
   * Time Trial results → Challenge a friend: a new challenge on that track
   * with this run (3 laps, like every challenge run) as try 1, then the
   * lobby to share it.
   */
  async fromTimeTrial(trackId: string, lapTimes: number[], replay: Replay | undefined, name: string, ready: () => void): Promise<string | null> {
    if (this.busy) return null;
    if (!replay) return 'No replay was recorded for this run';
    this.busy = true;
    try {
      const made = await this.client.create(trackId, rulesetOf(trackId), name);
      rememberChallenge(made, true);
      const v = await this.client.attempt(made.code, made.ruleset, name, lapTimes, replay);
      ready();
      this.adopt(v, `Your ${fmt(lapTimes.reduce((a, l) => a + l, 0))} is the time to beat. Send ${v.code} to your friends: as many tries as they like, 7 days.`);
      return null;
    } catch (e) {
      return message(e);
    } finally {
      this.busy = false;
    }
  }

  /** Lobby → Race. */
  race() {
    if (this.needsReload()) {
      location.reload();
      return;
    }
    if (!this.raceState().canRace) return;
    if (!this.takeName()) return;
    this.close();
    this.host.race();
  }

  /** Results → Try again. */
  raceAgain() {
    if (this.raceState().canRace) this.host.race();
  }

  /** The share sheet where there is one, otherwise copy the link. */
  async share() {
    const v = this.view;
    if (!v) return;
    const url = `${location.origin}/?c=${v.code}`;
    const track = this.host.tracks.find((t) => t.id === v.trackId)?.name ?? 'Kart Racer 3';
    const text = challengeText(track, v.leader, v.board[0]?.you === true);
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Kart Racer 3 challenge', text, url });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      this.host.toast(`Link copied: ${url}`);
    } catch {
      this.host.toast(`Share this link: ${url}`);
    }
  }

  /**
   * A run is done: show it straight away, send it to be checked, then show
   * the board. Resolves when the server has answered.
   */
  async finished(lapTimes: number[], replay: Replay | undefined) {
    const v = this.view;
    if (!v) return;
    const totalMs = lapTimes.reduce((a, l) => a + l, 0);
    const n = v.mine.length + 1;
    const pending = [...v.mine, totalMs];
    this.ui.showChallengeResults(`Try ${n}`, totalMs, pending, 'Checking your run…');
    try {
      if (!replay) throw new ChallengeError('No replay was recorded for this run');
      const next = await this.client.attempt(v.code, v.ruleset, this.host.name(), lapTimes, replay);
      this.view = next;
      rememberChallenge(next, false);
      const place = next.board.findIndex((r) => r.you) + 1;
      const lead = place === 1 ? 'You lead!' : `You're ${UI.ordinal(place)} of ${next.board.length}.`;
      this.ui.fillAttempts('#results-laps', next.mine, totalMs);
      this.ui.renderChallengeBoard('#results-lb', next.board, 5);
      $('#submit-status').textContent = `Saved. ${lead}`;
      $('#results-badge').textContent = 'New leader!';
      $('#results-badge').classList.toggle('hidden', !(place === 1 && next.leader?.totalMs === totalMs));
    } catch (e) {
      $('#submit-status').textContent = message(e);
      this.ui.renderChallengeBoard('#results-lb', v.board, 5);
    }
    this.ui.resultButtons(this.raceState().canRace ? 'Try again' : null, true);
  }

  private status(text: string) {
    $('#ch-status').textContent = text;
  }
}

const fmt = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}` : `${s.toFixed(3)}s`;
};

function message(e: unknown): string {
  if (e instanceof ChallengeError) return e.message;
  console.error(e);
  return 'Something went wrong';
}

/** The share message: a dare to beat the leader's 3-lap time. */
export function challengeText(track: string, leader: { name: string; totalMs: number } | null, youLead: boolean): string {
  if (!leader) return `Race me on ${track} in Kart Racer 3. 3 laps, best time wins 🏁`;
  return youLead
    ? `I did 3 laps of ${track} in ${fmt(leader.totalMs)}. Think you can beat it? 🏁`
    : `${leader.name} did 3 laps of ${track} in ${fmt(leader.totalMs)}. Think you can beat it? 🏁`;
}
