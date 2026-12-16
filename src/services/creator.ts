/**
 * The game's side of "Race the creator" (src/shared/creatorApi.ts):
 *  - the owner's device: opening the game once with ?creator=<CREATOR_KEY>
 *    stores the key here; from then on its fastest 3-lap runs (Time Trials,
 *    challenge and creator runs) are uploaded as the ghost visitors race.
 *  - visitors: fetch that ghost, and challenge the owner after a run.
 */
import type { ChallengeView } from '../shared/challengesApi';
import type { CreatorView, PingResult } from '../shared/creatorApi';
import { ChallengeError, deviceId } from './challenges';
import { load, save } from './storage';

export type { CreatorView, PingResult };

const KEY = 'creatorKey';

/** this device's creator key, if it has one */
export function creatorKey(): string | null {
  const k = load<string | null>(KEY, null);
  return typeof k === 'string' && k ? k : null;
}

export function forgetCreatorKey() {
  save(KEY, null);
}

/** ?creator=<key> stores it, ?creator=off forgets it. True if the URL had one. */
export function takeCreatorParam(params: URLSearchParams): boolean {
  const k = params.get('creator');
  if (k === null) return false;
  params.delete('creator');
  save(KEY, k && k !== 'off' ? k : null);
  return true;
}

/** the fastest total this device has had accepted, per track and rules (skips pointless uploads) */
const uploadedKey = (trackId: string, ruleset: string) => `creatorRun:${trackId}:${ruleset}`;
export const uploadedTotal = (trackId: string, ruleset: string) => load<number | null>(uploadedKey(trackId, ruleset), null);

export type CreatorChallenge = ChallengeView & { ping: PingResult; creatorName: string };

export class CreatorClient {
  constructor(private readonly base = '/api/creator') {}

  get(trackId: string): Promise<CreatorView> {
    return this.call(`${this.base}?t=${encodeURIComponent(trackId)}`, undefined);
  }

  /** On the creator device: upload a run if it beats the last one sent. Resolves the stored best, or null if nothing was sent. */
  async offer(trackId: string, ruleset: string, lapTimes: number[], replay: unknown): Promise<{ totalMs: number; stored: boolean } | null> {
    if (!creatorKey()) return null;
    const totalMs = lapTimes.reduce((a, l) => a + l, 0);
    const prev = uploadedTotal(trackId, ruleset);
    if (prev !== null && prev <= totalMs) return null;
    const r = await this.call<{ stored: boolean; totalMs: number | null }>(`${this.base}/ghost`, { trackId, ruleset, lapTimes, replay });
    if (r.totalMs !== null) save(uploadedKey(trackId, ruleset), r.totalMs);
    return r.totalMs === null ? null : { totalMs: r.totalMs, stored: r.stored };
  }

  challenge(trackId: string, ruleset: string, name: string, lapTimes: number[], replay: unknown, liveCode?: string): Promise<CreatorChallenge> {
    return this.call(`${this.base}/challenge`, { trackId, ruleset, name, deviceId: deviceId(), lapTimes, replay, liveCode });
  }

  /** From a live lobby: ping the owner with the room's link. */
  invite(trackId: string, liveCode: string, name: string): Promise<{ ping: PingResult; creatorName: string }> {
    return this.call(`${this.base}/invite`, { trackId, liveCode, name, deviceId: deviceId() });
  }

  private async call<T>(url: string, body: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    const key = creatorKey();
    if (key) headers['x-creator-key'] = key;
    let res: Response;
    try {
      res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ChallengeError("Can't reach the server. Check your connection and try again");
    }
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!data) throw new ChallengeError('Racing the creator is not available here');
    if (!res.ok) throw new ChallengeError(data.error ?? `Something went wrong (${res.status})`);
    return data;
  }
}
