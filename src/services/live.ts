/**
 * The game's connection to a live race room (party/ on Cloudflare, rules in
 * src/shared/liveRoom.ts): the plain browser WebSocket with our own
 * reconnect, a clock synced to the room's, and pose frames both ways.
 */
import {
  decodeFrame, encodePoses, RECONNECT_GRACE_MS, type LiveError, type LiveLook, type LiveSpeed, type LivePose, type ServerMsg,
} from '../shared/liveProtocol';

export type RoomView = Extract<ServerMsg, { t: 'room' }>;
export type LiveStatus = 'connecting' | 'open' | 'lost' | 'closed';

/** Where the rooms are: production for the real site, staging for previews, wrangler dev locally. */
function liveUrl(): string {
  const env = import.meta.env.VITE_LIVE_URL as string | undefined;
  if (env) return env;
  const host = location.hostname;
  if (host === 'kart-racer-3.vercel.app') return 'wss://kart-racer-3-live.bilalm354.workers.dev';
  if (host === 'localhost' || host === '127.0.0.1') return 'ws://127.0.0.1:8790';
  return 'wss://kart-racer-3-live-staging.bilalm354.workers.dev';
}

/** A secret per room, kept for the tab, so a reload or a dropped connection gets the same seat back. */
function roomToken(code: string): string {
  const key = `live-token:${code}`;
  let t = sessionStorage.getItem(key);
  if (!t || !/^[A-Za-z0-9_-]{16,64}$/.test(t)) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    t = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(key, t);
  }
  return t;
}

export const LIVE_ERRORS: Record<LiveError | 'busy', string> = {
  missing: 'No online race with that code. Check it, or create one.',
  taken: 'That code was just taken. Try again.',
  full: 'That race is full, or already started.',
  bad: 'Something went wrong with the race.',
  busy: 'Online races are busy right now. Try a challenge instead!',
};

export type RivalReplay = Extract<ServerMsg, { t: 'replay' }>;

export interface LiveHandlers {
  room(v: RoomView): void;
  replay(r: RivalReplay): void;
  /** `seat`: who sent them (null from an older game, which only plays 2-seat rooms); `practice`: from practice laps */
  poses(p: LivePose[], seat: number | null, practice: boolean): void;
  status(s: LiveStatus): void;
  error(e: LiveError | 'busy'): void;
}

export class LiveClient {
  private ws: WebSocket | null = null;
  private readonly token: string;
  private closed = false;
  private everOpened = false;
  private lostAt = 0;
  private retry = 0;
  private retryTimer = 0;
  /** server clock minus ours, from the fastest ping round trips */
  private offset = 0;
  private samples: { rtt: number; offset: number }[] = [];
  view: RoomView | null = null;

  constructor(
    readonly code: string,
    private readonly hello: { name: string; color?: number; look?: LiveLook; create?: { trackId: string; ruleset: string; creator?: boolean; gp?: { trackId: string; ruleset: string }[] } },
    private readonly on: LiveHandlers,
  ) {
    this.token = roomToken(code);
    this.connect();
  }

  /** A server timestamp on this device's clock (Date.now). */
  toLocal(serverMs: number): number {
    return serverMs - this.offset;
  }

  /** The room's clock now. */
  serverNow(): number {
    return Date.now() + this.offset;
  }

  get synced(): boolean {
    return this.samples.length >= 3;
  }

  private connect() {
    this.on.status('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${liveUrl()}/room/${this.code}`);
    } catch {
      this.on.error('busy');
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.everOpened = true;
      this.retry = 0;
      this.lostAt = 0;
      this.on.status('open');
      // once a room exists, a reconnect is a rejoin, never a second create
      const create = this.view ? undefined : this.hello.create;
      this.send({ t: 'hello', name: this.hello.name, token: this.token, color: this.hello.color, ...(this.hello.look ? { look: this.hello.look } : {}), ...(create ? { create } : {}) });
      this.syncClock();
    });
    ws.addEventListener('message', (e) => this.message(e.data));
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      // never connected at all: the server is down or out of free requests
      if (!this.everOpened) {
        this.closed = true;
        this.on.error('busy');
        this.on.status('closed');
        return;
      }
      if (!this.lostAt) this.lostAt = Date.now();
      this.on.status('lost');
      if (Date.now() - this.lostAt > RECONNECT_GRACE_MS * 3) {
        this.closed = true;
        this.on.status('closed');
        return;
      }
      const wait = Math.min(4000, 400 * 2 ** this.retry++);
      this.retryTimer = window.setTimeout(() => this.connect(), wait);
    });
  }

  private message(data: unknown) {
    if (data instanceof ArrayBuffer) {
      const f = decodeFrame(data);
      if (f) this.on.poses(f.poses, f.seat, f.practice);
      return;
    }
    if (typeof data !== 'string') return;
    let m: ServerMsg;
    try {
      m = JSON.parse(data) as ServerMsg;
    } catch {
      return;
    }
    if (m.t === 'pong') {
      const now = Date.now();
      const rtt = now - m.c;
      this.samples.push({ rtt, offset: m.s - (m.c + rtt / 2) });
      // trust the quickest round trips most
      const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
      this.offset = best.reduce((a, b) => a + b.offset, 0) / best.length;
    } else if (m.t === 'room') {
      this.view = m;
      this.on.room(m);
    } else if (m.t === 'replay') {
      this.on.replay(m);
    } else if (m.t === 'error') {
      this.closed = true;
      this.on.error(m.error);
    }
  }

  /** A few pings to learn the room's clock (the start of a race is set by it). */
  private syncClock() {
    for (let i = 0; i < 6; i++) {
      window.setTimeout(() => this.send({ t: 'ping', c: Date.now() }), i * 150);
    }
  }

  private send(msg: object | ArrayBuffer) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(msg instanceof ArrayBuffer ? msg : JSON.stringify(msg));
    return true;
  }

  ready(ready: boolean) {
    this.send({ t: 'ready', ready });
  }

  /** between races: the next track, or a Grand Prix over several */
  course(tracks: { trackId: string; ruleset: string }[], speed: LiveSpeed = 'normal') {
    this.send(speed === 'normal' ? { t: 'course', tracks } : { t: 'course', tracks, speed });
  }

  /** the kart colour changed in the Garage */
  look(color: number, look: LiveLook) {
    // a reconnect says hello with it too
    this.hello.color = color;
    this.hello.look = look;
    this.send({ t: 'look', color, look });
  }

  /** on practice laps on a map, or (null) back in the lobby */
  practice(map: string | null) {
    this.send({ t: 'practice', map });
  }

  finish(ms: number) {
    this.send({ t: 'finish', ms });
  }

  /** After the finish: for the rival's phone to check our time. */

  sendReplay(lapTimes: number[], replay: unknown) {
    this.send({ t: 'replay', lapTimes, replay });
  }

  sendPoses(poses: LivePose[], practice = false) {
    this.send(encodePoses(poses, this.view?.you ?? 0, practice));
  }

  /** Give up the seat and close. */
  leave() {
    this.send({ t: 'leave' });
    this.close();
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
