/** The creator tables in Neon (db/migrations/0004_creator.sql, 0006). lap_ms holds a run's total; only laps = 3 rows count. */
import type { CreatorDb } from '../src/shared/creatorApi.js';
import { CHALLENGE_LAPS } from '../src/shared/challengeRules.js';
import { connect } from './_neon.js';

export function neonCreatorDb(url: string): CreatorDb {
  const { sql, ensure } = connect(url);
  return {
    async getGhost(trackId, ruleset) {
      await ensure();
      const rows = await sql`select lap_ms, ghost from creator_ghosts where track_id = ${trackId} and ruleset = ${ruleset} and laps = ${CHALLENGE_LAPS}`;
      const r = rows[0];
      return r ? { totalMs: Number(r.lap_ms), ghost: r.ghost } : null;
    },
    async putGhost(g) {
      await ensure();
      const rows = await sql`
        insert into creator_ghosts (track_id, ruleset, lap_ms, replay, ghost, updated_at, laps)
        values (${g.trackId}, ${g.ruleset}, ${g.totalMs}, ${JSON.stringify(g.replay)}::jsonb, ${JSON.stringify(g.ghost)}::jsonb, ${g.updatedAt}, ${CHALLENGE_LAPS})
        on conflict (track_id, ruleset) do update
          set lap_ms = excluded.lap_ms, replay = excluded.replay, ghost = excluded.ghost, updated_at = excluded.updated_at, laps = excluded.laps
          where creator_ghosts.laps <> excluded.laps or creator_ghosts.lap_ms > excluded.lap_ms
        returning lap_ms`;
      return rows.length > 0;
    },
    async addPing(p) {
      await ensure();
      await sql`insert into creator_pings (code, device_hash, ip_hash, created_at) values (${p.code}, ${p.deviceHash}, ${p.ipHash}, ${p.createdAt})`;
    },
    async pingsSince(since, visitor) {
      await ensure();
      const t = since.toISOString();
      const rows = visitor
        ? await sql`select count(*) as n from creator_pings where created_at > ${t} and (device_hash = ${visitor.deviceHash} or ip_hash = ${visitor.ipHash})`
        : await sql`select count(*) as n from creator_pings where created_at > ${t}`;
      return Number(rows[0]?.n ?? 0);
    },
  };
}
