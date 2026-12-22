/**
 * Live races for 2 to 4 players (docs/multiplayer-plan.md, phase 3), everything
 * that isn't driving: create or join a room, the lobby (who's in, ready,
 * invite), starting every phone together, and after the finish checking each
 * rival's time by re-simulating their replay. game.ts drives the race itself
 * (GameMode 'live') and asks this class about the room.
 */
import { normalizeCode, randomCode } from '../shared/challengeRules';
import { LIVE_GP_POINTS, LIVE_LAPS, LIVE_PLAYERS, liveRuleset, roomSpeed, type LiveError, type LiveLook, type LiveSpeed, type PublicSlot } from '../shared/liveProtocol';
import { cleanName } from '../shared/scoreRules';
import { TRACK_RULES } from '../shared/trackRules';
import { verifyReplay } from '../shared/verifyReplay';
import { CreatorClient, type PingResult } from '../services/creator';
import { LIVE_ERRORS, LiveClient, type LiveStatus, type RivalReplay, type RoomView } from '../services/live';
import type { LivePose } from '../shared/liveProtocol';
import { RACE_COUNTDOWN_S } from '../sim/replay';
import type { TrackDef } from '../track/tracks';
import { PADDOCK } from '../track/paddock';
import { addSavedGhost, formatTime, loadHeadToHead } from '../services/storage';
import { $, hex, miniMap, syncRovingTabindex, wireRadioGroup } from './ui';
import type { UI } from './ui';

export interface LiveRival {
  /** their seat in the room */
  seat: number;
  /** their place on the grid */
  gridSlot: number;
  name: string;
  /** the colour they picked, null if their game is older and didn't say */
  color: number | null;
  /** livery, number and name plate, null if their game didn't say */
  look: LiveLook | null;
}

export interface LiveRaceStart {
  /** this phone's grid slot: the room's seated players, packed in seat order */
  slot: number;
  gridSize: number;
  /** when the countdown starts, on this device's clock (Date.now) */
  countdownAt: number;
  rivals: LiveRival[];
  /** the room races at Easy speed (sim/easy.ts) */
  easy: boolean;
}

export interface LiveHost {
  readonly tracks: TrackDef[];
  currentTrackId(): string;
  selectTrack(id: string): void;
  name(): string;
  setName(name: string): void;
  /** the player's kart colour (index into KART_COLORS) */
  kartColor(): number;
  /** the player's livery, number and name plate (for the other phones) */
  kartLook(): LiveLook;
  /** CSS colour of a kart colour index, for the lobby */
  colorCss(i: number): string;
  /** no live race has this code: try it as a challenge. False if there's none either */
  tryChallenge(code: string): Promise<boolean>;
  /** both are ready: race (the room's track is already selected) */
  startLive(start: LiveRaceStart): void;
  /** the room changed while racing or on the results (rival dropped, finished, ...) */
  roomChanged(): void;
  rivalPoses(p: LivePose[], seat: number, practice: boolean): void;
  toast(text: string): void;
  /** on the title screen behind the lobby, free to show the room's track */
  idle(): boolean;
  /** to the title screen (the room's track behind it), keeping the room */
  toLobby(): void;
  /** drive practice laps on a map (a track id or PADDOCK) while waiting */
  startPractice(map: string): void;
  /** the map being practised on, null if not practising */
  practising(): string | null;
}

/** the online home's cards: start a room, join one, or start one and ping the game's creator */
type HomeMode = 'create' | 'join' | 'creator';

/** What we know of the rival's finish. */
export interface RivalResult {
  /** time they reported, or the one their replay proved */
  ms: number | null;
  checked: 'pending' | 'ok' | 'bad';
}

const rulesetOf = (trackId: string) => TRACK_RULES[trackId]?.ruleset ?? 'dev';

export class LiveFlow {
  private client: LiveClient | null = null;
  /** goAt of the race we started, so a room update doesn't start it twice */
  private startedGoAt: number | null = null;
  private creating = 0;
  private lastCode = '';
  /** set while a visitor waits for the game's creator to answer a ping */
  private creatorName: string | null = null;
  /** the lobby's status line while they haven't joined yet */
  private creatorNote = '';
  /** the lobby's empty seat while it's meant for them (the note can be below the fold on a phone) */
  private creatorSeat = '';
  /** "Play Bilal": ping the creator with this room's link once the room exists */
  private pingCreator = false;
  private readonly creatorClient = new CreatorClient();
  /** joining a typed or linked code: what to do if no live race has it */
  private onMissing: ((code: string) => void) | null = null;
  /** each rival's finish, by seat */
  private results = new Map<number, RivalResult>();
  /** the seats that started the current race, in grid order */
  private startSeats: number[] = [];
  /** the race we started is at Easy speed */
  raceEasy = false;
  /** the "Race starting" banner's ticker */
  private bannerTimer = 0;

  constructor(private readonly ui: UI, private readonly host: LiveHost) {
    // in the room, before each race: the seat whose turn it is picks the track, or a Grand Prix (its own screen)
    ui.buildTrackPicker(host.tracks, host.currentTrackId(), (id) => {
      this.client?.course([this.course(id)], this.speed());
      this.pickTrack(false);
    }, $('.live-next-tracks'), 'nextTrack');
    // practice while waiting: the Paddock or any track
    ui.buildTrackPicker([PADDOCK, ...host.tracks], '', (id) => this.practice(id), $('.live-practice-maps'), 'practiceMap');
    const kind = $('#live .live-kind');
    kind.querySelectorAll<HTMLElement>('[data-live-kind]').forEach((b) =>
      b.addEventListener('click', () => this.setGp(b.dataset.liveKind === 'gp')));
    wireRadioGroup(kind);
    const speed = $('#live .live-speed');
    speed.querySelectorAll<HTMLElement>('[data-live-speed]').forEach((b) =>
      b.addEventListener('click', () => this.setSpeed(b.dataset.liveSpeed === 'easy' ? 'easy' : 'normal')));
    wireRadioGroup(speed);
    const modes = $('#live .live-modes');
    modes.querySelectorAll<HTMLElement>('[data-live-mode]').forEach((b) =>
      b.addEventListener('click', () => this.setHomeMode(b.dataset.liveMode as HomeMode)));
    wireRadioGroup(modes);
    $('#live-join').addEventListener('submit', (e) => {
      e.preventDefault();
      this.joinTyped();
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

  /** Every seat but this player's, in seat order. */
  otherSeats(): number[] {
    const you = this.view?.you ?? 0;
    return Array.from({ length: LIVE_PLAYERS }, (_, i) => i).filter((i) => i !== you);
  }

  /** A seat's player, if anyone's in it. */
  slotOf(seat: number): PublicSlot | null {
    return this.view?.slots[seat] ?? null;
  }

  /** What we know of a rival's finish. */
  result(seat: number): RivalResult {
    let r = this.results.get(seat);
    if (!r) this.results.set(seat, (r = { ms: null, checked: 'pending' }));
    return r;
  }

  // ------------------------------------------------------------- dialog

  /** the dialog's home: create a room, or join one by code (`Got a code?` opens on join) */
  open(mode: 'create' | 'join' = 'create') {
    this.showView('home');
    this.setHomeMode(mode);
    this.status('');
    this.ui.overlay('live', true);
    if (mode === 'join') $('#live-code').focus();
  }

  private homeMode: HomeMode = 'create';

  private setHomeMode(mode: HomeMode) {
    this.homeMode = mode;
    document.querySelectorAll<HTMLElement>('#live [data-live-mode]').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.liveMode === mode)));
    syncRovingTabindex($('#live .live-modes'));
    $('#live-join').classList.toggle('hidden', mode !== 'join');
    $('#live-go').textContent = mode === 'join' ? 'Join race' : mode === 'creator' ? 'Ping Bilal' : 'Create race';
    this.status('');
  }

  /** the home screen's main button */
  go() {
    if (this.homeMode === 'join') this.joinTyped();
    else this.create(this.homeMode === 'creator');
  }

  private joinTyped() {
    const code = normalizeCode($<HTMLInputElement>('#live-code').value);
    if (!code) {
      this.status('Codes are 4 letters, like KQXT');
      $('#live-code').focus();
      return;
    }
    this.join(code, (c) => this.tryChallenge(c));
  }

  /**
   * From a ?r= link, or a code typed in the Challenge dialog. Codes look the
   * same for both, so a code that isn't a live race is tried as a challenge,
   * unless `onMissing` says otherwise.
   */
  openCode(code: string, onMissing?: (code: string) => void) {
    this.showView('home');
    this.setHomeMode('join');
    $<HTMLInputElement>('#live-code').value = code;
    this.ui.overlay('live', true);
    this.join(code, onMissing ?? ((c) => this.tryChallenge(c)));
  }

  private tryChallenge(code: string) {
    this.ui.overlay('live', false);
    void this.host.tryChallenge(code).then((found) => {
      if (found) return;
      this.showView('home');
      this.ui.overlay('live', true);
      this.status(`No online race or challenge with code ${code}. Check it, or create one.`);
    });
  }

  /** in the room, on the track screen (or the practice maps) instead of the lobby */
  private picking = false;
  private choosingPractice = false;

  private showView(which: 'home' | 'lobby' | 'track' | 'practice') {
    if (which === 'home') this.picking = this.choosingPractice = false;
    document.querySelectorAll<HTMLElement>('#live .live-view').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== which));
    $<HTMLInputElement>('#live-name').value = this.host.name();
    $('#live [data-action="close"]').textContent = which === 'home' ? 'Close' : 'Leave';
    $('#live .live-leave').classList.toggle('hidden', which !== 'lobby');
    // on the home screen the status line sits just above its Back / Create buttons
    const status = $('#live-status');
    if (which === 'home') $('#live .live-home-buttons').before(status);
    else $('#live .live-leave').before(status);
  }

  /** it's this player's turn to pick the next track (and the room isn't halfway through a Grand Prix) */
  private myPick(v: RoomView): boolean {
    return v.picker === v.you && !this.midGp(v) && (v.phase === 'lobby' || v.phase === 'done' || v.phase === 'starting');
  }

  private midGp(v: RoomView): boolean {
    return !!v.gp && v.gp.raced > 0 && v.gp.raced < v.gp.tracks.length;
  }

  /** Lobby → the track screen (Single race / Grand Prix, the track), and back. Only on your pick. */
  pickTrack(on: boolean) {
    const v = this.view;
    if (!v) return;
    this.picking = on && this.myPick(v);
    this.choosingPractice = false;
    this.renderLobby(v);
    (this.picking
      ? $('#live .live-kind [aria-checked="true"]')
      : $<HTMLButtonElement>('#live-track').disabled ? $('#live-ready') : $('#live-track')).focus();
  }

  /** Lobby → Practice: the map list, and back. */
  choosePractice(on: boolean) {
    const v = this.view;
    if (!v) return;
    this.choosingPractice = on;
    this.picking = false;
    this.renderLobby(v);
    (on ? $('#live .live-practice-maps .track-card') : $('#live [data-action="live-practice"]')).focus();
  }

  /** Escape: off the track or practice screen back to the lobby. False if there was nowhere to go back to. */
  back(): boolean {
    if (this.choosingPractice) {
      this.choosePractice(false);
      return true;
    }
    if (!this.picking) return false;
    this.pickTrack(false);
    return true;
  }

  private practice(map: string) {
    if (!this.client || !this.view) return;
    this.choosingPractice = false;
    this.client.practice(map);
    this.ui.overlay('live', false);
    this.host.startPractice(map);
    this.renderMini(this.view);
  }

  /** Practice → Lobby (the mini panel's button, or the pause menu). */
  endPractice() {
    this.client?.practice(null);
    $('#live-mini').classList.add('hidden');
    this.host.toLobby();
    this.ui.overlay('live', true);
    if (this.view) this.renderLobby(this.view);
  }

  /** The Garage changed the kart's colour or looks: rivals see it. */
  sendLook() {
    this.client?.look(this.host.kartColor(), this.host.kartLook());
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
    this.creatorNote = `Waiting for ${creatorName} to join live (up to 10 minutes). Your challenge is saved either way.`;
    this.creatorSeat = `Waiting for ${creatorName}…`;
    this.pingCreator = false;
    this.creating = 0;
    this.onMissing = null;
    this.showView('lobby');
    this.ui.overlay('live', true);
    this.connect(code, this.host.name() || 'Player', { trackId, ruleset: rulesetOf(trackId), creator: true });
  }

  private course(id: string) {
    return { trackId: id, ruleset: rulesetOf(id) };
  }

  /** every track, in the game's order: a live Grand Prix */
  private gpCourse() {
    return this.host.tracks.map((t) => this.course(t.id));
  }

  /**
   * A new room on the track last raced; the track (or a Grand Prix) is picked
   * in the room. `creator`: "Play Bilal", which pings the game's creator with
   * the room's link and comes with its track picked (it can still be changed).
   */
  create(creator = false) {
    this.creatorName = null;
    this.pingCreator = false;
    const name = this.takeName();
    if (!name) return;
    this.pingCreator = creator;
    this.creating++;
    this.onMissing = null;
    // (a daily isn't raced online: start from the first track)
    const cur = this.host.currentTrackId();
    const first = this.host.tracks.some((t) => t.id === cur) ? cur : this.host.tracks[0]!.id;
    this.connect(randomCode(), name, { trackId: first, ruleset: rulesetOf(first), creator });
  }

  /** The room is up: ping the creator with its link, and say in the lobby how that went. */
  private async sendCreatorPing(v: RoomView) {
    const client = this.client;
    this.creatorName = 'Bilal';
    this.creatorNote = this.creatorSeat = 'Pinging Bilal…';
    let ping: PingResult = 'failed';
    try {
      const r = await this.creatorClient.invite(v.trackId, v.code, v.slots[v.you]?.name ?? this.host.name());
      ping = r.ping;
      if (this.client === client) this.creatorName = r.creatorName;
    } catch {
      // no server, or no connection: the link below still works
    }
    // they left (or moved to another room) before the answer came
    if (this.client !== client) return;
    const who = this.creatorName;
    this.creatorNote = ping === 'sent' ? `${who} got a ping on their phone! Stay here up to 10 minutes. Practice while you wait?`
      : ping === 'limited' ? `${who} was pinged not long ago. Stay here in case they join, or invite a friend.`
        : `Couldn't ping ${who} right now. Invite a friend with the link instead.`;
    this.creatorSeat = ping === 'sent' ? `Pinged! Waiting for ${who}…` : ping === 'limited' ? `Waiting for ${who}…` : `Couldn't ping ${who}`;
    if (this.view && !$('#live').classList.contains('hidden')) this.renderLobby(this.view);
  }

  /** Track screen → Single race / Grand Prix (all tracks). */
  setGp(on: boolean) {
    const v = this.view;
    if (!v || !this.client || !this.myPick(v) || (!!v.gp === on && v.picked)) return;
    this.client.course(on ? this.gpCourse() : [this.course(this.nextTrack(v))], this.speed());
  }

  /** The room's speed class (normal if it's one this game doesn't know). */
  private speed(): LiveSpeed {
    return (this.view && roomSpeed(this.view)) ?? 'normal';
  }

  /** Track screen → Normal / Easy: every seat races at that speed. */
  setSpeed(speed: LiveSpeed) {
    const v = this.view;
    if (!v || !this.client || !this.myPick(v) || this.midGp(v) || (this.speed() === speed && v.picked)) return;
    this.client.course(v.gp ? this.gpCourse() : [this.course(this.nextTrack(v))], speed);
  }


  /** the track the next race in this room is on (a Grand Prix moves on once a race has points) */
  nextTrack(v: RoomView): string {
    const gp = v.gp;
    if (!gp || gp.raced <= gp.index) return v.trackId;
    return (gp.tracks[gp.index + 1] ?? gp.tracks[0]!).trackId;
  }

  join(code: string, onMissing: ((code: string) => void) | null = null) {
    this.creatorName = null;
    this.pingCreator = false;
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
    this.client = new LiveClient(code, { name, color: this.host.kartColor(), look: this.host.kartLook(), create }, {
      room: (v) => this.onRoom(v),
      poses: (p, seat, practice) => {
        // an older game's frames say no seat: in a 2-player race it's the other one
        const from = seat ?? (this.startSeats.length === 2 ? this.startSeats.find((x) => x !== this.view?.you) : undefined);
        if (from !== undefined && from !== this.view?.you) this.host.rivalPoses(p, from, practice);
      },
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
      this.create(this.pingCreator);
      return;
    }
    this.client?.close();
    this.client = null;
    this.creating = 0;
    this.hideBanner();
    $('#live-mini').classList.add('hidden');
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
    if (this.pingCreator) {
      this.pingCreator = false;
      void this.sendCreatorPing(v);
    }
    // keep the world on the room's next track while waiting in the lobby (not under results or practice)
    const next = this.nextTrack(v);
    if (this.host.idle() && this.host.tracks.some((t) => t.id === next) && this.host.currentTrackId() !== next) this.host.selectTrack(next);
    // everyone ready: a banner counts down, then the race pulls everyone to the grid
    if (v.phase === 'starting' && v.startAt !== null && !this.needsReload(v)) this.showBanner(this.client!.toLocal(v.startAt));
    else this.hideBanner();
    // every phone started a race: go!
    if (v.phase === 'countdown' && v.goAt !== null && v.goAt !== this.startedGoAt && !this.needsReload(v)) {
      this.startedGoAt = v.goAt;
      this.results.clear();
      this.startSeats = v.slots.flatMap((x, i) => (x ? [i] : []));
      this.raceEasy = roomSpeed(v) === 'easy';
      this.picking = this.choosingPractice = false;
      $('#live-mini').classList.add('hidden');
      if (this.host.currentTrackId() !== v.trackId) this.host.selectTrack(v.trackId);
      this.ui.overlay('live', false);
      this.host.startLive({
        slot: this.startSeats.indexOf(v.you),
        gridSize: this.startSeats.length,
        countdownAt: this.client!.toLocal(v.goAt) - RACE_COUNTDOWN_S * 1000,
        rivals: this.startSeats.filter((i) => i !== v.you).map((i) => ({
          seat: i,
          gridSlot: this.startSeats.indexOf(i),
          name: v.slots[i]?.name ?? 'Rival',
          color: v.slots[i]?.color ?? null,
          look: v.slots[i]?.look ?? null,
        })),
        easy: this.raceEasy,
      });
      return;
    }
    for (const seat of this.startSeats) {
      const x = v.slots[seat];
      const r = seat === v.you ? null : this.result(seat);
      if (r && x?.finishMs != null && r.checked === 'pending') r.ms = x.finishMs;
    }
    if (this.startedGoAt !== null && v.goAt === this.startedGoAt) this.host.roomChanged();
    // the track screen closes once it's no longer this player's pick
    if (this.picking && !this.myPick(v)) this.picking = false;
    if (!$('#live').classList.contains('hidden')) this.renderLobby(v);
    this.renderMini(v);
  }

  /** "Race starting 5": over whatever is on screen (lobby, Garage, practice, results). */
  private showBanner(at: number) {
    const el = $('#live-banner');
    const tick = () => {
      const s = Math.max(0, Math.ceil((at - Date.now()) / 1000));
      $('#live-banner-s').textContent = String(s);
      if (s <= 0) window.clearInterval(this.bannerTimer);
    };
    if (el.dataset.at !== String(at)) {
      window.clearInterval(this.bannerTimer);
      el.dataset.at = String(at);
      this.bannerTimer = window.setInterval(tick, 200);
    }
    tick();
    el.classList.remove('hidden');
  }

  private hideBanner() {
    window.clearInterval(this.bannerTimer);
    const el = $('#live-banner');
    delete el.dataset.at;
    el.classList.add('hidden');
  }

  /** While practising: the room in a corner, with Ready. */
  private renderMini(v: RoomView) {
    const box = $('#live-mini');
    const on = this.host.practising() !== null && v.phase !== 'countdown' && v.phase !== 'racing';
    box.classList.toggle('hidden', !on);
    if (!on) return;
    $('#live-mini-code').textContent = v.code;
    const list = $('#live-mini-players');
    list.innerHTML = '';
    v.slots.forEach((s, i) => {
      if (!s) return;
      const li = document.createElement('li');
      const dot = document.createElement('i');
      dot.className = 'kart-dot';
      dot.style.background = this.host.colorCss(i === v.you ? this.host.kartColor() : s.color ?? 1);
      const n = document.createElement('span');
      n.textContent = i === v.you ? 'You' : s.name;
      const st = document.createElement('b');
      st.textContent = !s.connected ? 'away' : s.ready ? '✓' : '…';
      st.className = s.ready && s.connected ? 'ok' : '';
      st.setAttribute('aria-label', !s.connected ? 'away' : s.ready ? 'ready' : 'not ready');
      li.append(dot, n, st);
      list.appendChild(li);
    });
    const ready = $<HTMLButtonElement>('#live-mini-ready');
    const me = v.slots[v.you];
    ready.textContent = me?.ready ? 'Not ready' : 'Ready';
    // nobody can ready before the track is picked
    ready.disabled = !v.picked;
    ready.title = v.picked ? '' : 'Waiting for the track pick';
  }

  private needsReload(v: RoomView): boolean {
    const speed = roomSpeed(v);
    return speed === null || liveRuleset(rulesetOf(v.trackId), speed) !== v.ruleset;
  }

  private renderLobby(v: RoomView, setStatus = true) {
    this.showView(this.picking ? 'track' : this.choosingPractice ? 'practice' : 'lobby');
    $('#live-title').textContent = this.picking ? 'Pick the race' : this.choosingPractice ? 'Practice' : v.picked && v.gp ? 'Online Grand Prix' : 'Play a friend online';
    const next = this.nextTrack(v);
    const def = this.host.tracks.find((t) => t.id === next);
    const track = def?.name ?? next;
    const meta = $('#live-meta');
    meta.innerHTML = '<span class="live-code"></span>';
    meta.querySelector('.live-code')!.textContent = v.code;
    meta.setAttribute('aria-label', `Room code ${v.code.split('').join(' ')}`);
    const gp = v.gp;
    const round = gp ? (gp.raced > gp.index ? (gp.index + 1 < gp.tracks.length ? gp.index + 2 : 1) : gp.index + 1) : 0;
    // the next race, one row: tap it to change
    const map = $('#live .live-track-map');
    map.innerHTML = def ? miniMap(def) : '';
    if (def) map.style.setProperty('--ground', hex(def.palette.grass));
    // whose pick it is: theirs gets "Your pick!" and the row to tap; everyone else sees who is picking
    const mine = this.myPick(v);
    const picker = v.slots[v.picker]?.name ?? 'Someone';
    const row = $<HTMLButtonElement>('#live-track');
    row.disabled = !mine;
    row.classList.toggle('unpicked', !v.picked);
    row.classList.toggle('mine', mine && !v.picked);
    $('#live .live-track-change').textContent = !mine ? '' : v.picked ? 'Change' : 'Pick';
    $('#live-pick-note').textContent = this.midGp(v) ? 'Grand Prix: the tracks come in order.'
      : mine ? (v.picked ? 'Your pick. Tap to change it.' : 'Your pick! Tap to choose the track.')
        : v.picked ? `${picker} picked the track.` : `${picker} is picking the track…`;
    $('#live-pick-note').classList.toggle('mine', mine && !v.picked);
    $('#live-track-name').textContent = v.picked ? track : mine ? 'Pick the track' : 'Not picked yet';
    const easy = roomSpeed(v) === 'easy' ? ' · Easy' : '';
    $('#live-track-sub').textContent = !v.picked ? `${v.laps} laps` : gp ? `Grand Prix · race ${round} of ${gp.tracks.length} · ${v.laps} laps${easy}` : `Single race · ${v.laps} laps${easy}`;
    map.classList.toggle('hidden', !v.picked);
    // the track screen: Single race on the picked track, or a Grand Prix of every track
    document.querySelectorAll('#live .live-next-tracks .track-card').forEach((c) => {
      c.setAttribute('aria-checked', String(!gp && (c as HTMLElement).dataset.nextTrack === next));
    });
    syncRovingTabindex($('#live .live-next-tracks'));
    const kind = $('#live .live-kind');
    kind.querySelectorAll<HTMLElement>('[data-live-kind]').forEach((b) =>
      b.setAttribute('aria-checked', String((b.dataset.liveKind === 'gp') === !!gp)));
    syncRovingTabindex(kind);
    $('#live-kind-note').textContent = gp
      ? `Every track in turn. Points per race: ${LIVE_GP_POINTS.join(' / ')}.`
      : 'One race of 3 laps. The next pick goes to the next racer.';
    if (this.speed() === 'easy') $('#live-kind-note').textContent += ' Easy: every kart is slower, for everyone.';
    $('#live .live-next-wrap').classList.toggle('hidden', !!gp);
    const speedGroup = $('#live .live-speed');
    speedGroup.querySelectorAll<HTMLElement>('[data-live-speed]').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.liveSpeed === this.speed())));
    syncRovingTabindex(speedGroup);
    const standings = $('#live-gp');
    standings.classList.toggle('hidden', !gp || gp.raced === 0);
    standings.innerHTML = '';
    if (gp) {
      v.slots
        .map((s, i) => ({ s, i, pts: gp.points[i] ?? 0 }))
        .filter((r) => r.s)
        .sort((a, b) => b.pts - a.pts)
        .forEach((r) => {
          const li = document.createElement('li');
          if (r.i === v.you) li.className = 'me';
          const n = document.createElement('span');
          n.className = 'n';
          n.textContent = r.i === v.you ? 'You' : r.s!.name;
          const p = document.createElement('span');
          p.className = 't';
          p.textContent = `${r.pts} pts`;
          li.append(n, p);
          standings.appendChild(li);
        });
    }
    const seated = v.slots.filter(Boolean).length;
    const list = $('#live-players');
    list.innerHTML = '';
    let firstEmpty = true;
    v.slots.forEach((s, i) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      const st = document.createElement('span');
      st.className = 'state';
      if (!s) {
        // one line asks for a friend; the other free seats stay quiet
        if (!firstEmpty) return;
        firstEmpty = false;
        n.textContent = seated === 1 ? (this.creatorName ? this.creatorSeat : 'Waiting for a friend…') : `Room for ${LIVE_PLAYERS - seated} more`;
        n.className = 'n';
        li.className = 'open';
        st.textContent = '';
      } else {
        n.className = 'n';
        n.textContent = i === v.you ? `${s.name} (you)` : s.name;
        const dot = document.createElement('i');
        dot.className = 'kart-dot';
        dot.setAttribute('aria-hidden', 'true');
        dot.style.background = this.host.colorCss(i === v.you ? this.host.kartColor() : s.color ?? 1);
        n.prepend(dot);
        st.textContent = !s.connected ? 'away' : s.ready ? 'ready' : 'not ready';
        if (s.connected && s.ready) st.classList.add('ok');
        // your record against this friend, from past online races on this device
        const h = i === v.you ? null : loadHeadToHead(s.name);
        if (h && h.w + h.l > 0) {
          const rec = document.createElement('small');
          rec.className = 'h2h';
          rec.textContent = `you ${h.w}-${h.l}`;
          rec.title = `Your record against ${s.name}: ${h.w} won, ${h.l} lost`;
          n.appendChild(rec);
        }
      }
      if (i === v.you) li.setAttribute('aria-current', 'true');
      li.append(n, st);
      list.appendChild(li);
    });
    const me = v.slots[v.you];
    const ready = $<HTMLButtonElement>('#live-ready');
    ready.disabled = false;
    if (this.needsReload(v)) {
      ready.textContent = 'Reload';
      this.status('This race uses a newer (or older) version of the game. Reload to join it.');
      return;
    }
    ready.textContent = me?.ready ? 'Not ready' : 'Ready';
    // nobody can ready until the next track is picked
    ready.disabled = !v.picked;
    const others = v.slots.filter((x, i): x is PublicSlot => !!x && i !== v.you);
    if (!setStatus) return;
    const away = others.find((o) => !o.connected);
    const waiting = others.filter((o) => !o.ready).map((o) => o.name);
    this.status(
      !others.length && this.creatorName ? this.creatorNote
      : !others.length ? `Invite friends with the link, or give them the code. Up to ${LIVE_PLAYERS} can race.`
        : away ? `${away.name} is away. Waiting for them to come back…`
          : v.phase === 'starting' ? 'Everyone is ready: the race is starting!'
            : !v.picked ? (mine ? 'Pick the track, then press Ready.' : `Ready opens once ${picker} picks the track. Practice while you wait?`)
              : me?.ready ? (waiting.length ? `Waiting for ${nameList(waiting)}…` : 'Starting…')
                : `The race starts when everyone is ready${seated < LIVE_PLAYERS ? `. ${LIVE_PLAYERS - seated} more can still join` : ''}.`,
    );
  }


  toggleReady() {
    const v = this.view;
    if (!v || !this.client) return;
    if (this.needsReload(v)) {
      location.reload();
      return;
    }
    if (!v.picked) return;
    this.client.ready(!v.slots[v.you]?.ready);
  }

  /** The results' main button: back to the lobby (or the track screen, if it's your pick), ready for a Grand Prix's next race. */
  againLabel(): string {
    const v = this.view;
    if (!v) return 'Lobby';
    if (this.midGp(v)) return 'Next race';
    return this.myPick(v) && !v.picked ? 'Pick next track' : 'Lobby';
  }

  /** Results → back to the room: a Grand Prix's next race readies at once; your pick opens the track screen. */
  rematch(ready = true) {
    const v = this.view;
    if (!v || !this.client) {
      this.open();
      return;
    }
    this.host.toLobby();
    this.picking = this.myPick(v) && !v.picked;
    this.choosingPractice = false;
    this.ui.overlay('live', true);
    this.renderLobby(v);
    if (ready && v.picked && this.midGp(v) && !v.slots[v.you]?.ready) this.client.ready(true);
  }

  /** Grand Prix points for the results screen, null outside a Grand Prix. */
  gpStandings(): { title: string; rows: { slot: number; points: number; gained: number }[]; last: boolean } | null {
    const v = this.view;
    const gp = v?.gp;
    if (!v || !gp) return null;
    const last = gp.raced >= gp.tracks.length;
    const rows = v.slots
      .map((s, i) => ({ s, slot: i, points: gp.points[i] ?? 0, gained: gp.raced > gp.index ? gp.gained[i] ?? 0 : 0 }))
      .filter((r) => r.s)
      .sort((a, b) => b.points - a.points);
    return { title: last ? 'Grand Prix final standings' : `Grand Prix · after race ${gp.raced} of ${gp.tracks.length}`, rows, last };
  }

  async share() {
    const v = this.view;
    if (!v) return;
    const url = `${location.origin}/?r=${v.code}`;
    const track = this.host.tracks.find((t) => t.id === v.trackId)?.name ?? 'Kart Racer 3';
    const text = `Race me online on ${track}! Kart Racer 3, code ${v.code}.`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Kart Racer 3 online race', text, url });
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
    this.picking = this.choosingPractice = false;
    this.hideBanner();
    $('#live-mini').classList.add('hidden');
    this.ui.overlay('live', false);
  }

  // ------------------------------------------------------------- racing

  sendPoses(p: LivePose[], practice = false) {
    this.client?.sendPoses(p, practice);
  }

  /** The room's clock now (practice poses are timed by it). */
  serverNow(): number {
    return this.client?.serverNow() ?? Date.now();
  }

  /** We crossed the line: tell the room, and send our replay for the rival to check. */
  finished(totalMs: number, lapTimes: number[], replay: unknown) {
    this.client?.finish(totalMs);
    if (replay) this.client?.sendReplay(lapTimes, replay);
  }

  private onReplay(r: RivalReplay) {
    const v = this.view;
    const grid = this.startSeats.indexOf(r.slot);
    if (!v || r.goAt !== this.startedGoAt || r.slot === v.you || grid < 0) return;
    const size = this.startSeats.length;
    // after the frame that showed the results: re-simulating takes a moment
    window.setTimeout(() => {
      const easy = this.raceEasy;
      const verdict = verifyReplay(v.trackId, r.lapTimes, r.replay, { laps: LIVE_LAPS, grid: { size, slot: grid }, ghost: true, easy });
      const res = this.result(r.slot);
      this.results.set(r.slot, verdict.ok ? { ms: verdict.totalMs, checked: 'ok' } : { ms: res.ms, checked: 'bad' });
      // their run joins your saved ghosts for this track (Time Trial can race it)
      const name = v.slots[r.slot]?.name;
      // (not an Easy race's: Time Trial runs at normal speed)
      if (verdict.ok && verdict.ghost && name && !easy) addSavedGhost(v.trackId, v.ruleset, { name, lap: verdict.ghost, at: Date.now() });
      this.host.roomChanged();
    }, 50);
  }

  /** One line per rival under the results about their time. */
  resultNote(rivals: { seat: number; name: string; ai: boolean }[]): string {
    return rivals.map(({ seat, name, ai }) => {
      const r = this.result(seat);
      if (ai) return `${name} lost connection, so the AI finished for them.`;
      if (this.slotOf(seat)?.left) return `${name} left the race.`;
      if (r.checked === 'ok') return `${name}'s ${formatTime(r.ms)} checked ✓`;
      if (r.checked === 'bad') return `${name}'s time didn't check out, so it doesn't count.`;
      return r.ms === null ? `Waiting for ${name} to finish…` : `Checking ${name}'s time…`;
    }).join(' ');
  }

  private status(text: string) {
    $('#live-status').textContent = text;
  }
}

/** "Ann", "Ann and Bo", "Ann, Bo and Cy" */
function nameList(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
