/**
 * In-memory ChallengeDb: unit tests, and the local stand-in server
 * (scripts/dev-api.ts) that `npm run dev` and the e2e test talk to.
 */
import type { AttemptRow, ChallengeDb, ChallengeRow } from './challengesApi.js';

type StoredAttempt = AttemptRow & { code: string; replay: unknown; ghost: unknown; ipHash: string };

export class MemoryChallengeDb implements ChallengeDb {
  readonly challenges = new Map<string, ChallengeRow & { creatorHash: string; ipHash: string }>();
  readonly rows: StoredAttempt[] = [];
  private nextId = 1;

  async getChallenge(code: string) {
    const c = this.challenges.get(code);
    return c ? { code: c.code, trackId: c.trackId, ruleset: c.ruleset, creatorName: c.creatorName, createdAt: c.createdAt, expiresAt: c.expiresAt, laps: c.laps } : null;
  }

  async createChallenge(row: ChallengeRow & { creatorHash: string; ipHash: string }) {
    if (this.challenges.has(row.code)) return false;
    this.challenges.set(row.code, { ...row });
    return true;
  }

  async attempts(code: string): Promise<AttemptRow[]> {
    return this.rows
      .filter((r) => r.code === code)
      .map(({ id, name, deviceHash, attempt, totalMs, createdAt }) => ({ id, name, deviceHash, attempt, totalMs, createdAt }));
  }

  async ghost(id: number) {
    return this.rows.find((r) => r.id === id)?.ghost ?? null;
  }

  async insertAttempt(r: Parameters<ChallengeDb['insertAttempt']>[0]) {
    if (this.rows.some((x) => x.code === r.code && x.deviceHash === r.deviceHash && x.attempt === r.attempt)) return false;
    this.rows.push({ ...r, id: this.nextId++ });
    return true;
  }

  async countSince(ipHash: string, since: Date) {
    const t = since.toISOString();
    const made = [...this.challenges.values()].filter((c) => c.ipHash === ipHash && c.createdAt > t).length;
    return made + this.rows.filter((r) => r.ipHash === ipHash && r.createdAt > t).length;
  }
}
