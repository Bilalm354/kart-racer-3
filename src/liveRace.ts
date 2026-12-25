import { Vector3 } from 'three';
import { KART_COLORS, kartCss, lookFrom, type KartLook, type KartView } from './render/kartModel';
import type { ChaseCamera } from './render/chaseCamera';
import { forwardSpeed, type KartState } from './sim/kartPhysics';
import type { RaceSim, Racer } from './sim/raceSim';
import { RACE_COUNTDOWN_S } from './sim/replay';
import { recordHeadToHead } from './services/storage';
import { PoseBuffer } from './services/poseBuffer';
import { POSE_HZ, POSES_PER_FRAME, RECONNECT_GRACE_MS, RIVAL_DELAY_S, type LivePose } from './shared/liveProtocol';
import type { LiveFlow, LiveRaceStart } from './ui/liveFlow';
import { $, type UI } from './ui/ui';

const TAG_POS = new Vector3();

/** A dropped rival's kart fades out over this long, seconds (and back in, if they return in time). */
const FADE_S = 1.5;
/** No pose for this long: a rival's kart stands still instead of spinning its wheels on the spot. */
const STILL_MS = 1000;

/** Another phone's kart in a live race. */
export interface LiveRival {
  seat: number;
  racer: Racer;
  name: string;
  buffer: PoseBuffer;
  /** Date.now() of the last pose from them */
  lastPoseAt: number;
  /** practice: the look their kart was built with (JSON), to rebuild it when it changes */
  lookKey?: string;
  /** they left, or dropped out for longer than the grace time: frozen, faded out, DNF in the results */
  out: boolean;
  /** how solid their kart is drawn: 1, down to 0 once they're out */
  fade: number;
  tag: HTMLElement;
  /** their race time once we know they finished (reported by the room), for the finish alert */
  doneMs: number | null;
}

/** A live race in progress (GameMode 'live'). */
export interface LiveRace {
  /** Date.now() at which the countdown starts, so every phone says GO together */
  countdownAt: number;
  started: boolean;
  rivals: LiveRival[];
  outbox: LivePose[];
  /** steps simulated since the countdown started */
  ticks: number;
  steps: number;
  /** Date.now() we finished, to stop sending poses a little after */
  finishedAt: number | null;
}

/** Practice laps while waiting in a live room: friends on the same map drive as ghosts. */
export interface Practice {
  map: string;
  /** one per other seat of the room, hidden while nobody there practises on this map */
  rivals: LiveRival[];
  outbox: LivePose[];
  steps: number;
}

/** practice poses carry the room's clock in seconds, wrapped to keep float32 precision (~0.5 ms) */
const PRACTICE_CLOCK_WRAP_MS = 4_096_000;

export interface LiveRaceHost {
  /** seconds per sim step */
  readonly step: number;
  live(): LiveFlow;
  sim(): RaceSim;
  player(): Racer;
  chase(): ChaseCamera;
  models(): KartView[];
  views(): KartState[];
  screen(): 'title' | 'race' | 'finished';
  gameMode(): string;
  resultsShown(): boolean;
  /** the name our own row shows in the results */
  playerName(): string;
  /** swap a kart's model for one in a new colour or look */
  remodel(r: Racer, color: number, look: KartLook | null): void;
  /** take a kart's dot off the track map, or put it back */
  mapGone(r: Racer, gone: boolean): void;
}

/**
 * The game's side of live races and practice: rivals' poses in and ours out,
 * dropped rivals (frozen, faded out, DNF), places and results, the finish alert,
 * rivals' name tags, and spectating after our finish. The room itself is ui/liveFlow.ts.
 */
export class LiveRaceGlue {
  /** a live race in progress */
  race: LiveRace | null = null;
  /** practice laps while waiting in a live room */
  practice: Practice | null = null;
  /** after finishing a live race early: the seat whose kart the camera follows, null when not watching */
  watching: number | null = null;
  /** name tags over live rivals' karts, one per seat that may race against you */
  private readonly rivalTags = [...document.querySelectorAll<HTMLElement>('.rival-tag')];
  /** steps between pose samples sent to a live rival */
  private readonly poseEvery: number;

  constructor(private readonly ui: UI, private readonly host: LiveRaceHost) {
    this.poseEvery = Math.round(1 / host.step / POSE_HZ);
  }

  /** A new race or practice: set up its rivals (racers 1.. of the new sim). */
  begin(liveStart: LiveRaceStart | undefined, practiceSeats: number[] | null, map: string) {
    const sim = this.host.sim();
    const live = this.host.live();
    this.practice = practiceSeats
      ? {
          map,
          rivals: practiceSeats.map((seat, i) => ({
            seat,
            racer: sim.racers[1 + i]!,
            name: live.slotOf(seat)?.name ?? '',
            lookKey: JSON.stringify(live.slotOf(seat)?.look ?? null),
            buffer: new PoseBuffer(),
            lastPoseAt: 0,
            out: false,
            fade: 1,
            tag: this.rivalTags[i]!,
            doneMs: null,
          })),
          outbox: [],
          steps: 0,
        }
      : null;
    for (const r of this.practice?.rivals ?? []) this.host.models()[r.racer.index]!.setVisible(false);
    this.race = liveStart
      ? {
          countdownAt: liveStart.countdownAt,
          started: false,
          rivals: liveStart.rivals.map((r, i) => ({
            seat: r.seat,
            racer: sim.racers[1 + i]!,
            name: r.name,
            buffer: new PoseBuffer(),
            lastPoseAt: liveStart.countdownAt + RACE_COUNTDOWN_S * 1000,
            out: false,
            fade: 1,
            tag: this.rivalTags[i]!,
            doneMs: null,
          })),
          outbox: [],
          ticks: 0,
          steps: 0,
          finishedAt: null,
        }
      : null;
  }

  endPractice() {
    this.practice = null;
    document.body.classList.remove('practising');
  }

  /** Poses from a rival's phone (LiveFlow passes them on). */
  rivalPoses(p: LivePose[], seat: number, practice: boolean) {
    const r = (practice ? this.practice : this.race)?.rivals.find((x) => x.seat === seat);
    if (!r || !p.length) return;
    // the practice clock wrapped round: start the buffer over
    const newest = r.buffer.newest;
    if (practice && newest && p[0]!.t < newest.t - 100) r.buffer.clear();
    r.buffer.push(p);
    r.lastPoseAt = Date.now();
  }

  /** Before each step: put each rival where their phone says, a little in the past. One who is out stays where they stopped. */
  feedRival(lr: LiveRace) {
    for (const rv of lr.rivals) {
      const r = rv.racer;
      this.checkOut(rv);
      const k = r.kart;
      const p = rv.out ? null : rv.buffer.sample(this.liveClock(lr) - RIVAL_DELAY_S);
      const still = { x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: 0, drift: 0 as const };
      const stopped = Date.now() - rv.lastPoseAt > STILL_MS;
      this.host.sim().setRemotePose(r, p ? (stopped ? { ...still, x: p.x, y: p.y, z: p.z, yaw: p.yaw } : p) : still);
      const to = rv.out ? 0 : 1;
      if (rv.fade !== to) {
        const step = this.host.step / FADE_S;
        rv.fade = rv.out ? Math.max(0, rv.fade - step) : Math.min(1, rv.fade + step);
        this.host.models()[r.index]!.setFade?.(rv.fade);
      }
    }
  }

  /**
   * A rival is out once they leave, or send nothing for the grace time without
   * having finished. Back in time (or their finish arrives after all): in again,
   * unless the room has ended the race without them.
   */
  private checkOut(rv: LiveRival) {
    const live = this.host.live();
    const slot = live.slotOf(rv.seat);
    // done racing isn't gone: their poses stop a few seconds after the line, and later the seat may be freed
    const home = rv.doneMs !== null || slot?.finishMs != null;
    const gone = !slot || slot.left || Date.now() - rv.lastPoseAt > RECONNECT_GRACE_MS;
    let out = rv.out;
    if (home) out = false;
    else if (gone) out = rv.racer.race.phase !== 'countdown';
    else if (live.view?.phase === 'racing') out = false;
    if (out === rv.out) return;
    rv.out = out;
    rv.racer.retired = out;
    this.host.mapGone(rv.racer, out);
    if (this.host.resultsShown()) {
      this.showLiveResults();
      this.updateWatching();
    }
  }

  /** After each step: sample our kart 20 times a second, send three at a time. */
  /**
   * Seconds since GO on the room's clock, for pose times. Not sim.sinceGo:
   * that is this player's race time, which stops at their finish, so poses
   * sent after it all carried the same time (and were dropped) and the rival
   * froze short of the line, then counted as dropped out.
   */
  private liveClock(lr: LiveRace): number {
    return lr.ticks * this.host.step - RACE_COUNTDOWN_S;
  }

  sendPose(lr: LiveRace) {
    const p = this.host.player();
    if (p.race.phase === 'countdown') return;
    // a few seconds after the finish is enough for the rival to see us cross the line
    if (lr.finishedAt !== null && Date.now() - lr.finishedAt > 5000) return;
    if (lr.steps++ % this.poseEvery !== 0) return;
    const k = p.kart;
    lr.outbox.push({ t: this.liveClock(lr), x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: forwardSpeed(k), drift: k.driftDir, progress: this.host.sim().progress(p),
      driftLevel: k.driftDir !== 0 ? k.driftLevel : 0, boostTime: k.boostTime, boostPower: k.boostPower, boostStrength: k.boostStrength,
    });
    if (lr.outbox.length >= POSES_PER_FRAME) {
      this.host.live().sendPoses(lr.outbox);
      lr.outbox = [];
    }
  }

  /**
   * While we're still racing: a rival who crossed the line gets a callout,
   * then a counter of how far behind them we are (it grows until we finish).
   */
  updateFinishGap(lr: LiveRace) {
    const el = $('#finish-gap');
    const racing = this.host.player().finishTime === null && this.host.player().race.phase === 'racing';
    let first: LiveRival | null = null;
    for (const rv of lr.rivals) {
      if (rv.doneMs === null) {
        const ms = this.host.live().slotOf(rv.seat)?.finishMs ?? null;
        if (ms === null) continue;
        rv.doneMs = ms;
        if (racing) this.ui.toast(`${rv.name} finished!`, 2000);
      }
      if (!first || rv.doneMs < first.doneMs!) first = rv;
    }
    if (!racing || !first) {
      if (!el.classList.contains('hidden')) el.classList.add('hidden');
      return;
    }
    const behind = Math.max(0, this.host.sim().sinceGo * 1000 - first.doneMs!);
    const text = `${first.name} finished · +${(behind / 1000).toFixed(1)} s`;
    if (el.textContent !== text) el.textContent = text;
    el.classList.remove('hidden');
  }

  /** At our finish: who beat us, who we beat, for the record against each friend. */
  recordHeadToHead(lr: LiveRace, mineMs: number) {
    for (const rv of lr.rivals) {
      if (this.host.live().slotOf(rv.seat)?.left) continue;
      const theirs = this.host.live().slotOf(rv.seat)?.finishMs ?? null;
      recordHeadToHead(rv.name, theirs === null || theirs > mineMs);
    }
  }

  /** Our place by finish: 1 + the rivals with a better time. */
  livePlace(): number {
    const lr = this.race;
    const mine = this.host.player().finishTime;
    if (!lr || mine === null) return this.host.player().place;
    return 1 + lr.rivals.filter((r) => {
      const t = this.rivalTimeMs(r);
      return t !== null && t < mine * 1000;
    }).length;
  }

  /** A rival's race time in ms once they've finished, as their phone reported it (checked when their replay arrives). */
  private rivalTimeMs(r: LiveRival): number | null {
    if (r.out) return null;
    const res = this.host.live().result(r.seat);
    if (res.checked === 'bad' || this.host.live().slotOf(r.seat)?.left) return null;
    return res.ms;
  }

  liveRoomChanged() {
    if (this.host.resultsShown() && this.host.gameMode() === 'live') {
      this.showLiveResults();
      this.updateWatching();
    }
  }

  showLiveResults() {
    const lr = this.race;
    if (!lr) return;
    const p = this.host.player();
    const mine = p.finishTime === null ? null : p.race.lapTimes.reduce((a, b) => a + b, 0);
    const rows = [
      { name: this.host.playerName(), color: p.spec.color, timeMs: mine, you: true, dnf: false },
      ...lr.rivals.map((r) => ({ name: r.name, color: r.racer.spec.color, timeMs: this.rivalTimeMs(r), you: false, dnf: r.out })),
    ];
    // finished first; a rival with no time yet goes below, one who is out last
    const rank = (r: { timeMs: number | null; dnf: boolean }) => (r.dnf ? 1e12 : r.timeMs ?? 1e11);
    rows.sort((a, b) => rank(a) - rank(b));
    this.ui.showRaceResults(rows, p.race.lapTimes);
    $('#submit-status').textContent = this.host.live().resultNote(lr.rivals);
    const gp = this.host.live().gpStandings();
    const you = this.host.live().view?.you ?? 0;
    this.ui.showGrandPrix(gp && {
      title: gp.title,
      rows: gp.rows.map((r) => ({
        name: r.slot === you ? this.host.playerName() : lr.rivals.find((x) => x.seat === r.slot)?.name ?? this.host.live().slotOf(r.slot)?.name ?? 'Rival',
        color: r.slot === you ? p.spec.color : lr.rivals.find((x) => x.seat === r.slot)?.racer.spec.color ?? 0,
        points: r.points,
        gained: r.gained,
        you: r.slot === you,
      })),
    });
    this.ui.resultButtons(this.host.live().againLabel(), false);
  }

  // ---------------------------------------------------------------- practice

  /** The room's clock in seconds (wrapped), for practice poses: every phone shares it. */
  private practiceClock(): number {
    return (this.host.live().serverNow() % PRACTICE_CLOCK_WRAP_MS) / 1000;
  }

  /** Before each practice step: friends on the same map where their phones say; the rest hidden. */
  feedPractice(pr: Practice) {
    const now = this.practiceClock();
    for (const rv of pr.rivals) {
      const slot = this.host.live().slotOf(rv.seat);
      const here = !!slot && slot.connected && slot.practice === pr.map && Date.now() - rv.lastPoseAt < 2000;
      if (here && slot.name !== rv.name) rv.name = slot.name;
      // someone new in the seat, or a colour or look changed in their Garage
      const lookKey = JSON.stringify(slot?.look ?? null);
      if (here && slot.color !== null && KART_COLORS[slot.color] && (slot.color !== rv.racer.spec.color || lookKey !== (rv.lookKey ?? 'null'))) {
        rv.lookKey = lookKey;
        this.host.remodel(rv.racer, slot.color, lookFrom(slot.look));
      }
      const p = here ? rv.buffer.sample(now - RIVAL_DELAY_S) : null;
      const model = this.host.models()[rv.racer.index]!;
      if (model.root.visible !== !!p) model.setVisible(!!p);
      if (p) this.host.sim().setRemotePose(rv.racer, p);
    }
  }

  sendPracticePose(pr: Practice) {
    if (pr.steps++ % this.poseEvery !== 0) return;
    const k = this.host.player().kart;
    pr.outbox.push({ t: this.practiceClock(), x: k.x, y: k.y, z: k.z, yaw: k.yaw, speed: forwardSpeed(k), drift: k.driftDir, progress: 0,
      driftLevel: k.driftDir !== 0 ? k.driftLevel : 0, boostTime: k.boostTime, boostPower: k.boostPower, boostStrength: k.boostStrength,
    });
    if (pr.outbox.length >= POSES_PER_FRAME) {
      this.host.live().sendPoses(pr.outbox, true);
      pr.outbox = [];
    }
  }

  // ---------------------------------------------------------------- spectate

  /** Live rivals still on track (not home, not gone): the karts a finished player can watch. */
  private stillRacing(): LiveRival[] {
    const lr = this.race;
    if (!lr) return [];
    return lr.rivals.filter((rv) => {
      if (rv.out) return false;
      const slot = this.host.live().slotOf(rv.seat);
      return !!slot && !slot.left && slot.finishMs === null && rv.doneMs === null;
    });
  }

  /** Finished a live race with others still out there: follow one of them, the results shrink to a corner. */
  startWatching() {
    const racing = this.stillRacing();
    if (!racing.length) return;
    // the kart nearest the line first: it's the next to finish
    racing.sort((a, b) => this.host.sim().progress(b.racer) - this.host.sim().progress(a.racer));
    this.watch(racing[0]!.seat);
  }

  private watch(seat: number) {
    this.watching = seat;
    this.host.chase().orbit = 0;
    this.host.chase().snap();
    const rv = this.race?.rivals.find((r) => r.seat === seat);
    $('#spectate-name').textContent = `Watching ${rv?.name ?? 'Rival'}`;
    $('#spectate').classList.remove('hidden');
    $('#results').classList.add('mini');
  }

  /** ◀ / ▶, ←/→ or a tap: the next kart still racing. */
  watchNext(dir: 1 | -1) {
    const racing = this.stillRacing();
    if (this.watching === null || !racing.length) return;
    const i = racing.findIndex((r) => r.seat === this.watching);
    const next = racing[(i + dir + racing.length) % racing.length]!;
    if (next.seat !== this.watching) this.watch(next.seat);
  }

  /** Everyone's home (or we left): the camera back on our kart, the results full size. */
  stopWatching() {
    if (this.watching === null) return;
    this.watching = null;
    this.host.chase().orbit = this.host.screen() === 'finished' ? 0.25 : this.host.chase().orbit;
    this.host.chase().snap();
    $('#spectate').classList.add('hidden');
    $('#results').classList.remove('mini');
  }

  /** While watching: move on when the kart we follow finishes; stop when nobody is left racing. */
  updateWatching() {
    if (this.watching === null) return;
    const racing = this.stillRacing();
    if (!racing.length) this.stopWatching();
    else if (!racing.some((r) => r.seat === this.watching)) this.watch(racing[0]!.seat);
  }

  /** The kart the camera follows: ours, or the one we watch. */
  cameraRacer(): Racer {
    const rv = this.watching === null ? undefined : this.race?.rivals.find((r) => r.seat === this.watching);
    return rv?.racer ?? this.host.player();
  }

  /** Live rivals' names float over their karts, so each stands apart from yours even in the same colour. */
  updateRivalTag() {
    const rivals = this.race?.rivals ?? this.practice?.rivals;
    const show = !!rivals && (this.host.screen() === 'race' || this.host.screen() === 'finished');
    const me = this.host.views()[this.cameraRacer().index]!;
    for (const tag of this.rivalTags) {
      const rv = show ? rivals!.find((r) => r.tag === tag && this.host.models()[r.racer.index]!.root.visible) : undefined;
      if (!rv) {
        if (!tag.classList.contains('hidden')) tag.classList.add('hidden');
        continue;
      }
      const v = this.host.views()[rv.racer.index]!;
      const p = TAG_POS.set(v.x, v.y + 1.7, v.z).project(this.host.chase().camera);
      const far = Math.hypot(v.x - me.x, v.z - me.z) > 160;
      const visible = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1 && !far;
      if (tag.dataset.name !== rv.name) {
        tag.dataset.name = rv.name;
        tag.textContent = rv.name;
        tag.style.setProperty('--kart', kartCss(rv.racer.spec.color));
      }
      tag.classList.toggle('hidden', !visible);
      tag.style.opacity = rv.fade < 1 ? String(rv.fade) : '';
      if (visible) {
        const x = ((p.x + 1) / 2) * window.innerWidth;
        const y = ((1 - p.y) / 2) * window.innerHeight;
        tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      }
    }
  }
}
