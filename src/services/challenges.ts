/**
 * The game's side of async challenges: talks to /api/challenges
 * (src/shared/challengesApi.ts), keeps this device's random id and the list
 * of challenges it created or joined ("My challenges") in localStorage.
 * Challenges are shared by nature, so there's no offline fallback: errors
 * come back as messages to show.
 */
import type { ChallengeView } from '../shared/challengesApi';
import type { GhostLap } from '../sim/ghost';
import { load, save } from './storage';

export type { ChallengeView };

export interface MyChallenge {
  code: string;
  trackId: string;
  creator: string;
  /** true if this device made it */
  created: boolean;
  /** ms since epoch, last opened */
  at: number;
  expiresAt: string;
}

const MINE_KEY = 'challenges';
const MINE_MAX = 20;

/** A random id for this device: a challenge board has one row per device. Never personal data. */
export function deviceId(): string {
  let id = load<string | null>('device', null);
  if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    id = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    save('device', id);
  }
  return id;
}

export function myChallenges(): MyChallenge[] {
  const list = load<MyChallenge[]>(MINE_KEY, []);
  return Array.isArray(list) ? list.filter((c) => c && typeof c.code === 'string') : [];
}

export function rememberChallenge(v: ChallengeView, created: boolean) {
  const old = myChallenges();
  const prev = old.find((c) => c.code === v.code);
  const entry: MyChallenge = {
    code: v.code, trackId: v.trackId, creator: v.creator, created: created || !!prev?.created, at: Date.now(), expiresAt: v.expiresAt,
  };
  save(MINE_KEY, [entry, ...old.filter((c) => c.code !== v.code)].slice(0, MINE_MAX));
}

/** The leader's ghost from the server, if it looks like one. */
export function leaderGhost(v: ChallengeView | null): GhostLap | null {
  return asGhost(v?.leader?.ghost);
}

/** A ghost run from the server, if it looks like one. */
export function asGhost(raw: unknown): GhostLap | null {
  const g = raw as Partial<GhostLap> | null | undefined;
  if (!g || typeof g.lapMs !== 'number' || typeof g.interval !== 'number' || !Array.isArray(g.data) || g.interval <= 0) return null;
  return g as GhostLap;
}

/** Ask the server, with the reason it gave if it said no. */
export class ChallengeError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

export class ChallengeClient {
  constructor(private readonly base = '/api/challenges') {}

  get(code: string): Promise<ChallengeView> {
    return this.call(`${this.base}?c=${encodeURIComponent(code)}&d=${deviceId()}`, undefined);
  }

  create(trackId: string, ruleset: string, name: string): Promise<ChallengeView> {
    return this.call(this.base, { trackId, ruleset, name, deviceId: deviceId() });
  }

  /** a 3-lap run: its lap times and replay */
  attempt(code: string, ruleset: string, name: string, lapTimes: number[], replay: unknown): Promise<ChallengeView> {
    return this.call(`${this.base}/attempt`, { code, ruleset, name, deviceId: deviceId(), lapTimes, replay });
  }

  private async call(url: string, body: unknown): Promise<ChallengeView> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ChallengeError("Can't reach the challenge server. Check your connection and try again");
    }
    const data = (await res.json().catch(() => null)) as (ChallengeView & { error?: string }) | null;
    if (!data) throw new ChallengeError('Challenges are not available here');
    if (!res.ok) throw new ChallengeError(data.error ?? `Something went wrong (${res.status})`, res.status);
    return data;
  }
}

/** "6 days left", "5 hours left"... */
export function timeLeft(ms: number): string {
  if (ms <= 0) return 'closed';
  const h = ms / 3_600_000;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    return `${d} day${d === 1 ? '' : 's'} left`;
  }
  if (h >= 1) {
    const n = Math.floor(h);
    return `${n} hour${n === 1 ? '' : 's'} left`;
  }
  return 'less than an hour left';
}
