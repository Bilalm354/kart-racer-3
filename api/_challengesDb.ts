/** The challenge tables in Neon (db/migrations/0003_challenges.sql, 0006). lap_ms holds a run's total. */
import type { ChallengeDb } from '../src/shared/challengesApi.js';
import { connect } from './_neon.js';

const iso = (v: unknown) => new Date(v as string).toISOString();

export function neonChallengeDb(url: string): ChallengeDb {
  const { sql, ensure } = connect(url);
  return {
    async getChallenge(code) {
      await ensure();
      const rows = await sql`select code, track_id, ruleset, creator_name, created_at, expires_at, laps from challenges where code = ${code}`;
      const r = rows[0];
      return r
        ? { code: String(r.code), trackId: String(r.track_id), ruleset: String(r.ruleset), creatorName: String(r.creator_name), createdAt: iso(r.created_at), expiresAt: iso(r.expires_at), laps: Number(r.laps) }
        : null;
    },
    async createChallenge(c) {
      await ensure();
      const rows = await sql`
        insert into challenges (code, track_id, ruleset, creator_name, creator_hash, ip_hash, created_at, expires_at, laps)
        values (${c.code}, ${c.trackId}, ${c.ruleset}, ${c.creatorName}, ${c.creatorHash}, ${c.ipHash}, ${c.createdAt}, ${c.expiresAt}, ${c.laps})
        on conflict (code) do nothing
        returning code`;
      return rows.length > 0;
    },
    async attempts(code) {
      await ensure();
      const rows = await sql`select id, name, device_hash, attempt, lap_ms, created_at from challenge_attempts where code = ${code}`;
      return rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        deviceHash: String(r.device_hash),
        attempt: Number(r.attempt),
        totalMs: Number(r.lap_ms),
        createdAt: iso(r.created_at),
      }));
    },
    async ghost(id) {
      await ensure();
      const rows = await sql`select ghost from challenge_attempts where id = ${id}`;
      return rows[0]?.ghost ?? null;
    },
    async insertAttempt(a) {
      await ensure();
      const rows = await sql`
        insert into challenge_attempts (code, name, device_hash, attempt, lap_ms, replay, ghost, ip_hash, created_at)
        values (${a.code}, ${a.name}, ${a.deviceHash}, ${a.attempt}, ${a.totalMs}, ${JSON.stringify(a.replay)}::jsonb,
                ${a.ghost === null ? null : JSON.stringify(a.ghost)}::jsonb, ${a.ipHash}, ${a.createdAt})
        on conflict (code, device_hash, attempt) do nothing
        returning id`;
      return rows.length > 0;
    },
    async countSince(ipHash, since) {
      await ensure();
      const t = since.toISOString();
      const rows = await sql`
        select (select count(*) from challenges where ip_hash = ${ipHash} and created_at > ${t})
             + (select count(*) from challenge_attempts where ip_hash = ${ipHash} and created_at > ${t}) as n`;
      return Number(rows[0]?.n ?? 0);
    },
  };
}
