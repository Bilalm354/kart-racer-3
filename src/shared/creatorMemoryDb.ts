/** In-memory CreatorDb: unit tests and scripts/dev-api.ts. */
import type { CreatorDb, CreatorGhostRow } from './creatorApi.js';

export class MemoryCreatorDb implements CreatorDb {
  readonly ghosts = new Map<string, CreatorGhostRow>();
  readonly pings: { code: string; deviceHash: string; ipHash: string; createdAt: string }[] = [];

  async getGhost(trackId: string, ruleset: string) {
    const g = this.ghosts.get(`${trackId}:${ruleset}`);
    return g ? { totalMs: g.totalMs, ghost: g.ghost } : null;
  }

  async putGhost(row: CreatorGhostRow) {
    const key = `${row.trackId}:${row.ruleset}`;
    const old = this.ghosts.get(key);
    if (old && old.totalMs <= row.totalMs) return false;
    this.ghosts.set(key, { ...row });
    return true;
  }

  async addPing(row: { code: string; deviceHash: string; ipHash: string; createdAt: string }) {
    this.pings.push({ ...row });
  }

  async pingsSince(since: Date, visitor?: { deviceHash: string; ipHash: string }) {
    const t = since.toISOString();
    return this.pings.filter((p) => p.createdAt > t && (!visitor || p.deviceHash === visitor.deviceHash || p.ipHash === visitor.ipHash)).length;
  }
}
