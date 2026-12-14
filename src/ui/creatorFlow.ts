/**
 * Race the creator (docs/multiplayer-plan.md, phase 2), everything around
 * the lap that isn't driving: fetch the owner's ghost for a track, show the
 * result against it, and "Challenge <owner>" (a normal challenge with this
 * lap as try 1, plus a Discord ping on the server). On the owner's device
 * (?creator=<key>) laps are uploaded instead. Game (game.ts) starts the
 * race in mode 'creator' and reports the finish.
 */
import type { ChallengeView } from '../shared/challengesApi';
import { randomCode } from '../shared/challengeRules';
import { cleanName } from '../shared/scoreRules';
import { TRACK_RULES } from '../shared/trackRules';
import { asGhost, ChallengeError } from '../services/challenges';
import { CreatorClient, creatorKey, forgetCreatorKey, type CreatorChallenge, type CreatorView } from '../services/creator';
import type { GhostLap } from '../sim/ghost';
import type { Replay } from '../sim/replay';
import type { TrackDef } from '../track/tracks';
import { $, UI } from './ui';

export interface CreatorHost {
  readonly tracks: TrackDef[];
  selectTrack(id: string): void;
  name(): string;
  toast(text: string): void;
  /** show a challenge's lobby (the one just made from this lap) */
  openChallenge(view: ChallengeView, note: string): void;
  /** wait in live room `code` for the owner, who was just pinged with its link */
  waitLive(code: string, trackId: string, creatorName: string): void;
}

const rulesetOf = (trackId: string) => TRACK_RULES[trackId]?.ruleset ?? 'dev';

export class CreatorFlow {
  private readonly client = new CreatorClient();
  /** the creator's lap being raced */
  view: CreatorView | null = null;
  private last: { trackId: string; lapMs: number; replay: Replay } | null = null;
  private busy = false;

  constructor(private readonly ui: UI, private readonly host: CreatorHost) {}

  get ghost(): GhostLap | null {
    return asGhost(this.view?.ghost);
  }

  get lapMs(): number | null {
    return this.view?.lapMs ?? null;
  }

  /** true on the owner's device */
  get isCreator(): boolean {
    return creatorKey() !== null;
  }

  private trackName(id: string) {
    return this.host.tracks.find((t) => t.id === id)?.name ?? id;
  }

  /**
   * Challenge dialog → Race the creator, on the picked track. Resolves true
   * if the race can start; otherwise `status` was told why.
   */
  async load(trackId: string, status: (t: string) => void): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    status('Loading…');
    try {
      const v = await this.client.get(trackId);
      if (v.ruleset !== rulesetOf(trackId)) {
        status('The game was updated. Reload the page to race.');
        return false;
      }
      if (!asGhost(v.ghost) && !v.creator) {
        status(`${v.name} hasn't set a lap on ${this.trackName(trackId)} yet. Pick another track!`);
        return false;
      }
      this.view = v;
      this.host.selectTrack(trackId);
      status('');
      return true;
    } catch (e) {
      status(message(e));
      return false;
    } finally {
      this.busy = false;
    }
  }

  /** After ?creator=: tell the owner whether the server knows the key. */
  async checkKey(trackId: string) {
    if (!this.isCreator) {
      this.host.toast('Creator mode is off on this device');
      return;
    }
    try {
      const v = await this.client.get(trackId);
      if (!v.creator) forgetCreatorKey();
      this.host.toast(v.creator ? 'This is now the creator device: your laps become the ghost visitors race' : 'That creator key is not right');
    } catch (e) {
      this.host.toast(message(e));
    }
  }

  /** A lap against the creator is done: compare, then upload (owner) or offer the challenge (visitor). */
  async finished(lapMs: number, replay: Replay | undefined) {
    const v = this.view;
    if (!v) return;
    const name = v.name;
    const target = v.lapMs;
    this.last = replay ? { trackId: v.trackId, lapMs, replay } : null;
    this.ui.showChallengeResults(v.creator ? 'Your lap' : `You vs ${name}`, lapMs, [], '');
    this.ui.fillVersus('#results-laps', [{ label: 'You', ms: lapMs, you: true }, ...(v.creator ? [] : [{ label: name, ms: target }])]);
    if (v.creator) {
      this.ui.resultButtons('Race again', false);
      $('#submit-status').textContent = 'Uploading your lap…';
      const up = await this.upload(v.trackId, lapMs, replay);
      $('#submit-status').textContent = up;
      return;
    }
    let verdict = '';
    if (target !== null) {
      const d = lapMs - target;
      verdict = d < 0 ? `You beat ${name} by ${secs(-d)}!` : d > 0 ? `${name} was ${secs(d)} faster.` : `Dead level with ${name}!`;
    }
    $('#submit-status').textContent = `${verdict} Challenge ${name} to beat your lap, 3 tries each.`;
    $('#results-badge').textContent = `Beat ${name}!`;
    $('#results-badge').classList.toggle('hidden', !(target !== null && lapMs < target));
    this.ui.resultButtons('Race again', false, this.last ? `Challenge ${name}` : null);
  }

  /**
   * After a Time Trial (not on the owner's device): offer "Challenge <owner>"
   * with its first lap, a lap from a standing start like theirs, if they have
   * a lap on this track.
   */
  async offerFromTimeTrial(trackId: string, firstLapMs: number, replay: Replay | undefined, stillShowing: () => boolean) {
    if (this.isCreator || !replay) return;
    try {
      const v = await this.client.get(trackId);
      if (v.ruleset !== rulesetOf(trackId) || v.lapMs === null || !stillShowing()) return;
      this.last = { trackId, lapMs: firstLapMs, replay };
      const d = firstLapMs - v.lapMs;
      const note = d < 0 ? `Your first lap beat ${v.name}'s best by ${secs(-d)}!` : `Your first lap: ${secs(firstLapMs)}. ${v.name}'s best: ${secs(v.lapMs)}.`;
      const status = $('#submit-status');
      status.textContent = [status.textContent, `${note} Challenge ${v.name} to beat it.`].filter(Boolean).join(' ');
      this.ui.resultButtons('Race again', false, `Challenge ${v.name}`);
    } catch {
      // no server here: no button
    }
  }

  /** On the owner's device, after any 1-lap run or Time Trial: keep the server's ghost up to date. */
  async offer(trackId: string, lapMs: number, replay: Replay | undefined) {
    if (!this.isCreator || !replay) return;
    try {
      const r = await this.client.offer(trackId, rulesetOf(trackId), lapMs, replay);
      if (r?.stored) this.host.toast(`New creator lap on ${this.trackName(trackId)}: ${secs(r.lapMs)}`);
    } catch (e) {
      this.host.toast(`Creator lap not uploaded: ${message(e)}`);
    }
  }

  private async upload(trackId: string, lapMs: number, replay: Replay | undefined): Promise<string> {
    if (!replay) return 'No replay was recorded for this lap';
    try {
      const r = await this.client.offer(trackId, rulesetOf(trackId), lapMs, replay);
      // refresh what the next run races against
      this.view = await this.client.get(trackId);
      if (!r) return `Your best here stays ${secs(this.view.lapMs ?? lapMs)}.`;
      return r.stored ? 'Saved: visitors now race this lap.' : `Your best here stays ${secs(r.lapMs)}.`;
    } catch (e) {
      return message(e);
    }
  }

  /** Results → Challenge <creator>. */
  async challenge() {
    const last = this.last;
    if (!last || this.busy) return;
    // a first-time visitor may only have typed a name in the results' name box
    const box = $<HTMLInputElement>('#name-input');
    const player = cleanName(this.host.name()) || (box.offsetParent !== null ? cleanName(box.value) : '');
    if (!player) {
      $('#submit-status').textContent = 'Type your name first, so they know who challenged them';
      if (box.offsetParent !== null) box.focus();
      return;
    }
    this.busy = true;
    $('#submit-status').textContent = 'Creating your challenge…';
    try {
      // a live room to wait in, in case the owner sees the ping straight away
      const liveCode = randomCode();
      const ch: CreatorChallenge = await this.client.challenge(last.trackId, rulesetOf(last.trackId), player, last.lapMs, last.replay, liveCode);
      this.last = null;
      const name = ch.creatorName;
      if (ch.ping === 'sent') {
        this.host.openChallenge(ch, `${name} has been sent your challenge! Share ${ch.code} with friends too.`);
        this.host.waitLive(liveCode, last.trackId, name);
        return;
      }
      const note = ch.ping === 'limited'
          ? `Challenge ${ch.code} made. ${name} was pinged recently, so send them the link with Share.`
          : `Challenge ${ch.code} made. Send ${name} the link with Share.`;
      this.host.openChallenge(ch, note);
    } catch (e) {
      $('#submit-status').textContent = message(e);
    } finally {
      this.busy = false;
    }
  }
}

const secs = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}` : `${s.toFixed(3)}s`;
};

function message(e: unknown): string {
  if (e instanceof ChallengeError) return e.message;
  console.error(e);
  return 'Something went wrong';
}
