/**
 * Vercel serverless function: GET /api/scores?track=id and POST /api/scores.
 * The only code that talks to the database. DATABASE_URL comes from the
 * Neon integration in the Vercel Marketplace; without it the endpoint
 * answers 503 and the game keeps scores on the device.
 */
import { neon } from '@neondatabase/serverless';
import { SCHEMA_STATEMENTS } from '../src/shared/schema.js';
import { handleScores, type Db } from '../src/shared/scoresApi.js';

function neonDb(url: string): Db {
  const sql = neon(url);
  // Create the table the first time this function instance runs (idempotent).
  let ready: Promise<unknown> | null = null;
  const ensure = () =>
    (ready ??= (async () => {
      for (const q of SCHEMA_STATEMENTS) await sql.query(q); // in order: the indexes need the table
    })().catch((e) => {
      ready = null;
      throw e;
    }));
  return {
    async top(trackId, ruleset, limit) {
      await ensure();
      const rows = await sql`
        select name, total_ms, best_lap_ms, created_at from (
          select distinct on (lower(name)) name, total_ms, best_lap_ms, created_at
          from scores where track_id = ${trackId} and ruleset = ${ruleset}
          order by lower(name), total_ms, created_at
        ) best
        order by total_ms, created_at
        limit ${limit}`;
      return rows.map((r) => ({
        name: String(r.name),
        totalMs: Number(r.total_ms),
        bestLapMs: Number(r.best_lap_ms),
        createdAt: new Date(r.created_at as string).toISOString(),
      }));
    },
    async countSince(ipHash, since) {
      await ensure();
      const rows = await sql`select count(*)::int as n from scores where ip_hash = ${ipHash} and created_at > ${since.toISOString()}`;
      return Number(rows[0]?.n ?? 0);
    },
    async insert(s) {
      await ensure();
      await sql`
        insert into scores (track_id, ruleset, name, total_ms, best_lap_ms, lap_ms, replay, ip_hash)
        values (${s.trackId}, ${s.ruleset}, ${s.name}, ${s.totalMs}, ${s.bestLapMs}, ${s.lapTimes}, ${s.replay === undefined ? null : JSON.stringify(s.replay)}::jsonb, ${s.ipHash})`;
    },
  };
}

const url = process.env.DATABASE_URL;
const db = url ? neonDb(url) : null;

const handle = (req: Request) => handleScores(req, db, process.env.SCORES_IP_SALT ?? 'kart-racer-3');
export const GET = handle;
export const POST = handle;
