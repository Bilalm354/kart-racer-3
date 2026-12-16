/** PushDb in memory: unit tests and scripts/dev-api.ts. */
import type { PushDb, PushSub } from './pushApi.js';

export class MemoryPushDb implements PushDb {
  subs: (PushSub & { ipHash: string; at: number; notifiedAt: number | null })[] = [];
  async save(s: PushSub & { ipHash: string }) {
    this.subs = this.subs.filter((x) => !(x.endpoint === s.endpoint && x.trackId === s.trackId));
    this.subs.push({ ...s, at: Date.now(), notifiedAt: null });
  }
  async countSince(ipHash: string, since: Date) {
    return this.subs.filter((s) => s.ipHash === ipHash && s.at > since.getTime()).length;
  }
  async remove(endpoint: string, trackId: string) {
    this.subs = this.subs.filter((s) => !(s.endpoint === endpoint && s.trackId === trackId));
  }
  async passed(trackId: string, ruleset: string, name: string, totalMs: number, prevMs: number | null, quietSince: Date, limit: number) {
    return this.subs
      .filter((s) => s.trackId === trackId && s.ruleset === ruleset && s.name.toLowerCase() !== name.toLowerCase())
      .filter((s) => s.notifiedAt === null || s.notifiedAt < quietSince.getTime())
      .filter((s) => s.totalMs > totalMs && (prevMs === null || s.totalMs <= prevMs))
      .sort((a, b) => a.totalMs - b.totalMs)
      .slice(0, limit);
  }
  async markNotified(endpoints: string[], trackId: string, at: Date) {
    for (const s of this.subs) if (s.trackId === trackId && endpoints.includes(s.endpoint)) s.notifiedAt = at.getTime();
  }
}
