/**
 * Live 2-player races (docs/multiplayer-plan.md, phase 3), everything that
 * isn't driving: create or join a room, the lobby (who's in, ready, invite),
 * starting both phones together, and after the finish checking the rival's
 * time by re-simulating their replay. game.ts drives the race itself
 * (GameMode 'live') and asks this class about the room.
 */
import { normalizeCode, randomCode } from '../shared/challengeRules';
import { LIVE_LAPS, type LiveError, type PublicSlot } from '../shared/liveProtocol';
import { cleanName } from '../shared/scoreRules';
import { TRACK_RULES } from '../shared/trackRules';
import { verifyReplay } from '../shared/verifyReplay';
import { LIVE_ERRORS, LiveClient, type LiveStatus, type RivalReplay, type RoomView } from '../services/live';
import type { LivePose } from '../shared/liveProtocol';
import { RACE_COUNTDOWN_S } from '../sim/replay';
import type { TrackDef } from '../track/tracks';
import { formatTime } from '../services/storage';
import { $ } from './ui';
import type { UI } from './ui';

export interface LiveRaceStart {
  /** this phone's grid slot, 0 or 1 */
  slot: number;
  /** when the countdown starts, on this device's clock (Date.now) */
  countdownAt: number;
  rivalName: string;
  /** the colour the rival picked, null if their game is older and didn't say */
  rivalColor: number | null;
}

export interface LiveHost {
  readonly tracks: TrackDef[];
  currentTrackId(): string;
  selectTrack(id: string): void;
  name(): string;
  setName(name: string): void;
  /** the player's kart colour (index into KART_COLORS) */
  kartColor(): number;
  /** CSS colour of a kart colour index, for the lobby */
  colorCss(i: number): string;
  /** no live race has this code: try it as a challenge. False if there's none either */
  tryChallenge(code: string): Promise<boolean>;
  /** both are ready: race (the room's track is already selected) */
  startLive(start: LiveRaceStart): void;
  /** the room changed while racing or on the results (rival dropped, finished, ...) */
  roomChanged(): void;
  rivalPoses(p: LivePose[]): void;
  toast(text: string): void;
}

/** What we know of the rival's finish. */
export interface RivalResult {
  /** time they reported, or the one their replay proved */
  ms: number | null;
  checked: 'pending' | 'ok' | 'bad';
}

const rulesetOf = (trackId: string) => TRACK_RULES[trackId]?.ruleset ?? 'dev';

export class LiveFlow {
  private client: LiveClient | null = null;
  private createTrack: string;
  /** goAt of the race we started, so a room update doesn't start it twice */
  private startedGoAt: number | null = null;
  private creating = 0;
  private lastCode = '';
  /** set while a visitor waits for the game's creator to answer a ping */
  private creatorName: string | null = null;
  /** joining a typed or linked code: what to do if no live race has it */
  private onMissing: ((code: string) => void) | null = null;
  rival: RivalResult = { ms: null, checked: 'pending' };

  constructor(private readonly ui: UI, private readonly host: LiveHost) {
    this.createTrack = host.currentTrackId();
    ui.buildTrackPicker(host.tracks, this.createTrack, (id) => (this.createTrack = id), $('.live-tracks'), 'liveTrack');
    $('#live-join').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeCode($<HTMLInputElement>('#live-code').value);
      if (!code) {
        this.status('Codes are 4 letters, like KQXT');
        $('#live-code').focus();
        return;
      }
      this.join(code, (c) => this.tryChallenge(c));
    });
    $('#live-code').addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      el.value = el.value.toUpperCase().replace(/[^A-Z]/g, '');
    });
  }

  get view(): RoomView | null {
    return this.client?.view ?? null;
  }

  get inRoom(): boolean {
    return this.client !== null;
  }

  /** The other seat, if anyone's in it. */
  get rivalSlot(): PublicSlot | null {
    const v = this.view;
    return v ? v.slots[1 - v.you] ?? null : null;
  }

  // ------------------------------------------------------------- dialog

  open() {
    this.showView('home');
    this.status('');
    this.ui.overlay('live', true);
  }

  /**
   * From a ?r= link, or a code typed in the Challenge dialog. Codes look the
   * same for both, so a code that isn't a live race is tried as a challenge,
   * unless `onMissing` says otherwise.
   */
  openCode(code: string, onMissing?: (code: string) => void) {
    this.showView('home');
    this.ui.overlay('live', true);
    this.join(code, onMissing ?? ((c) => this.tryChallenge(c)));
  }

  private tryChallenge(code: string) {
    this.ui.overlay('live', false);
    void this.host.tryChallenge(code).then((found) => {
      if (found) return;
      this.showView('home');
      this.ui.overlay('live', true);
      this.status(`No live race or challenge with code ${code}. Check it, or create one.`);
    });
  }

  private showView(which: 'home' | 'lobby') {
    document.querySelectorAll<HTMLElement>('#live .live-view').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== which));
    $<HTMLInputElement>('#live-name').value = this.host.name();
    $('#live [data-action="close"]').textContent = which === 'home' ? 'Close' : 'Leave';
  }

  private takeName(): string | null {
    const input = $<HTMLInputElement>('#live-name');
    // joining by link skips the name box: fall back to the saved one
    const name = cleanName(input.value) || cleanName(this.host.name());
    if (!name) {
      this.status('Type your name first');
      input.focus();
      return null;
    }
    input.value = name;
    this.host.setName(name);
    return name;
  }

  /** After "Challenge <creator>": a live room the owner can join from the ping, for 10 minutes. */
  waitForCreator(code: string, trackId: string, creatorName: string) {
    this.creatorName = creatorName;
    this.creating = 0;
    this.onMissing = null;
    this.showView('lobby');
    this.ui.overlay('live', true);
    this.connect(code, this.host.name() || 'Player', { trackId, ruleset: rulesetOf(trackId), creator: true });
  }

  create() {
    this.creatorName = null;
    const name = this.takeName();
    if (!name) return;
    this.creating++;
    this.onMissing = null;
    this.connect(randomCode(), name, { trackId: this.createTrack, ruleset: rulesetOf(this.createTrack) });
  }

  join(code: string, onMissing: ((code: string) => void) | null = null) {
    this.creatorName = null;
    this.onMissing = onMissing;
    const name = cleanName($<HTMLInputElement>('#live-name').value) || cleanName(this.host.name()) || 'Player';
    this.host.setName(name);
    this.creating = 0;
    this.connect(code, name);
  }

  private connect(code: string, name: string, create?: { trackId: string; ruleset: string; creator?: boolean }) {
    this.client?.close();
    this.startedGoAt = null;
    this.lastCode = code;
    this.status('Connecting…');
    this.client = new LiveClient(code, { name, color: this.host.kartColor(), create }, {
      room: (v) => this.onRoom(v),
      poses: (p) => this.host.rivalPoses(p),
      replay: (r) => this.onReplay(r),
      status: (s) => this.onStatus(s),
      error: (e) => this.onError(e),
    });
  }

  private onStatus(s: LiveStatus) {
    if (s === 'lost') {
      this.status('Connection lost. Reconnecting…');
      this.host.roomChanged();
    } else if (s === 'closed' && this.client) {
      this.status('Disconnected from the race.');
      this.host.roomChanged();
    }
  }

  private onError(e: LiveError | 'busy') {
    // a new code collided with a room in use: just pick another
    if (e === 'taken' && this.creating > 0 && this.creating < 4) {
      this.create();
      return;
    }
    this.client?.close();
    this.client = null;
    this.creating = 0;
    const missing = this.onMissing;
    this.onMissing = null;
    if (e === 'missing' && missing) {
      missing(this.lastCode);
      return;
    }
    this.showView('home');
    if (!this.ui.topDialog()) this.ui.overlay('live', true);
    this.status(LIVE_ERRORS[e]);
  }

  private onRoom(v: RoomView) {
    this.creating = 0;
    this.onMissing = null;
    if (this.host.tracks.some((t) => t.id === v.trackId) && this.host.currentTrackId() !== v.trackId) this.host.selectTrack(v.trackId);
    // both phones started a race: go!
    if (v.phase === 'countdown' && v.goAt !== null && v.goAt !== this.startedGoAt && !this.needsReload(v)) {
      this.startedGoAt = v.goAt;
      this.rival = { ms: null, checked: 'pending' };
      this.ui.overlay('live', false);
      this.host.startLive({
        slot: v.you,
        countdownAt: this.client!.toLocal(v.goAt) - RACE_COUNTDOWN_S * 1000,
        rivalName: v.slots[1 - v.you]?.name ?? 'Rival',
        rivalColor: v.slots[1 - v.you]?.color ?? null,
      });
      return;
    }
    const rival = v.slots[1 - v.you];
    if (rival?.finishMs != null && this.rival.checked === 'pending') this.rival.ms = rival.finishMs;
    if (this.startedGoAt !== null && v.goAt === this.startedGoAt && (v.phase === 'racing' || v.phase === 'countdown' || v.phase === 'done')) {
      this.host.roomChanged();
    }
    if (!$('#live').classList.contains('hidden')) this.renderLobby(v);
  }

  private needsReload(v: RoomView): boolean {
    return rulesetOf(v.trackId) !== v.ruleset;
  }

  private renderLobby(v: RoomView) {
    this.showView('lobby');
    $('#live-title').textContent = 'Live race';
    const track = this.host.tracks.find((t) => t.id === v.trackId)?.name ?? v.trackId;
    const meta = $('#live-meta');
    meta.innerHTML = '<span class="live-code"></span><span></span>';
    meta.querySelector('.live-code')!.textContent = v.code;
    meta.querySelectorAll('span')[1]!.textContent = `${track} · ${v.laps} laps`;
    const list = $('#live-players');
    list.innerHTML = '';
    v.slots.forEach((s, i) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      const st = document.createElement('span');
      st.className = 'state';
      if (!s) {
        n.textContent = 'Waiting for a friend…';
        st.textContent = '';
      } else {
        n.textContent = i === v.you ? `${s.name} (you)` : s.name;
        const dot = document.createElement('i');
        dot.className = 'kart-dot';
        dot.setAttribute('aria-hidden', 'true');
        dot.style.background = this.host.colorCss(i === v.you ? this.host.kartColor() : s.color ?? 1);
        n.prepend(dot);
        st.textContent = !s.connected ? 'away' : s.ready ? 'ready' : 'not ready';
        if (s.connected && s.ready) st.classList.add('ok');
      }
      if (i === v.you) li.setAttribute('aria-current', 'true');
      li.append(n, st);
      list.appendChild(li);
    });
    const me = v.slots[v.you];
    const ready = $('#live [data-action="live-ready"]');
    if (this.needsReload(v)) {
      ready.textContent = 'Reload';
      this.status('This race uses a newer (or older) version of the game. Reload to join it.');
      return;
    }
    ready.textContent = me?.ready ? 'Not ready' : 'Ready';
    const other = v.slots[1 - v.you];
    this.status(
      !other && this.creatorName ? `Waiting for ${this.creatorName} to join live (up to 10 minutes). Your challenge is saved either way.`
      : !other ? `Send ${v.code} to a friend: Invite shares a link.`
        : !other.connected ? `${other.name} is away. Waiting for them to come back…`
          : me?.ready ? `Waiting for ${other.name}…` : 'Press Ready when you are.',
    );
  }

  toggleReady() {
    const v = this.view;
    if (!v || !this.client) return;
    if (this.needsReload(v)) {
      location.reload();
      return;
    }
    this.client.ready(!v.slots[v.you]?.ready);
  }

  /** Results → Rematch: back to the lobby, ready. */
  rematch() {
    const v = this.view;
    if (!v || !this.client) {
      this.open();
      return;
    }
    this.ui.overlay('live', true);
    this.renderLobby(v);
    if (!v.slots[v.you]?.ready) this.client.ready(true);
  }

  async share() {
    const v = this.view;
    if (!v) return;
    const url = `${location.origin}/?r=${v.code}`;
    const track = this.host.tracks.find((t) => t.id === v.trackId)?.name ?? 'Kart Racer 3';
    const text = `Race me live on ${track}! Kart Racer 3, code ${v.code}.`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Kart Racer 3 live race', text, url });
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

  /** Close the dialog and give up the seat. */
  leave() {
    this.client?.leave();
    this.client = null;
    this.startedGoAt = null;
    this.ui.overlay('live', false);
  }

  // ------------------------------------------------------------- racing

  sendPoses(p: LivePose[]) {
    this.client?.sendPoses(p);
  }

  /** We crossed the line: tell the room, and send our replay for the rival to check. */
  finished(totalMs: number, lapTimes: number[], replay: unknown) {
    this.client?.finish(totalMs);
    if (replay) this.client?.sendReplay(lapTimes, replay);
  }

  private onReplay(r: RivalReplay) {
    const v = this.view;
    if (!v || r.goAt !== this.startedGoAt || r.slot === v.you) return;
    // after the frame that showed the results: re-simulating takes a moment
    window.setTimeout(() => {
      const verdict = verifyReplay(v.trackId, r.lapTimes, r.replay, { laps: LIVE_LAPS, grid: { size: 2, slot: r.slot } });
      this.rival = verdict.ok ? { ms: verdict.totalMs, checked: 'ok' } : { ms: this.rival.ms, checked: 'bad' };
      this.host.roomChanged();
    }, 50);
  }

  /** One line under the results about the rival's time. */
  resultNote(rivalName: string, ai: boolean): string {
    if (ai) return `${rivalName} lost connection, so the AI finished for them.`;
    if (this.rivalSlot?.left) return `${rivalName} left the race.`;
    if (this.rival.checked === 'ok') return `${rivalName}'s ${formatTime(this.rival.ms)} checked ✓`;
    if (this.rival.checked === 'bad') return `${rivalName}'s time didn't check out, so it doesn't count.`;
    return this.rival.ms === null ? `Waiting for ${rivalName} to finish…` : `Checking ${rivalName}'s time…`;
  }

  private status(text: string) {
    $('#live-status').textContent = text;
  }
}
