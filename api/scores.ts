/**
 * Vercel serverless function: GET /api/scores?track=id and POST /api/scores.
 * The only code that talks to the database. DATABASE_URL comes from the
 * Neon integration in the Vercel Marketplace; without it the endpoint
 * answers 503 and the game keeps scores on the device.
 */
import { handleScores, type Db } from '../src/shared/scoresApi.js';
import { connect } from './_neon.js';
import { SCORE_MODES, type ScoreMode } from '../src/shared/scoreRules.js';

const asMode = (m: unknown): ScoreMode => (SCORE_MODES as readonly unknown[]).includes(m) ? (m as ScoreMode) : 'tt';

function neonDb(url: string): Db {
  // creates the tables the first time this function instance runs (idempotent)
  const { sql, ensure } = connect(url);
  return {
    async top(trackId, ruleset, limit) {
      await ensure();
      const rows = await sql`
        select id, name, total_ms, best_lap_ms, created_at, has_replay from (
          select distinct on (lower(name)) id, name, total_ms, best_lap_ms, created_at, replay is not null as has_replay
          from scores where track_id = ${trackId} and ruleset = ${ruleset} and mode = 'tt'
          order by lower(name), total_ms, created_at
        ) best
        order by total_ms, created_at
        limit ${limit}`;
      return rows.map((r) => ({
        mode: 'tt' as const,
        ...(r.has_replay ? { id: Number(r.id) } : {}),
        name: String(r.name),
        totalMs: Number(r.total_ms),
        bestLapMs: Number(r.best_lap_ms),
        createdAt: new Date(r.created_at as string).toISOString(),
      }));
    },
    async laps(trackId, ruleset, ai, limit) {
      await ensure();
      const rows = await sql`
        select mode, name, total_ms, best_lap_ms, created_at from (
          select distinct on (lower(name)) mode, name, total_ms, best_lap_ms, created_at
          from scores
          where track_id = ${trackId} and ruleset = ${ruleset} and (mode <> 'bots' or ai = ${ai})
          order by lower(name), best_lap_ms, created_at
        ) best
        order by best_lap_ms, created_at
        limit ${limit}`;
      return rows.map((r) => ({
        mode: asMode(r.mode),
        name: String(r.name),
        totalMs: Number(r.total_ms),
        bestLapMs: Number(r.best_lap_ms),
        createdAt: new Date(r.created_at as string).toISOString(),
      }));
    },
    async run(id) {
      await ensure();
      const rows = await sql`select track_id, ruleset, mode, lap_ms, replay from scores where id = ${id}`;
      const r = rows[0];
      if (!r) return null;
      return { trackId: String(r.track_id), ruleset: String(r.ruleset), mode: asMode(r.mode), lapTimes: (r.lap_ms as number[]).map(Number), replay: r.replay };
    },
    async countSince(ipHash, since) {
      await ensure();
      const rows = await sql`select count(*)::int as n from scores where ip_hash = ${ipHash} and created_at > ${since.toISOString()}`;
      return Number(rows[0]?.n ?? 0);
    },
    async insert(s) {
      await ensure();
      await sql`
        insert into scores (track_id, ruleset, mode, ai, name, total_ms, best_lap_ms, lap_ms, replay, ip_hash)
        values (${s.trackId}, ${s.ruleset}, ${s.mode}, ${s.ai}, ${s.name}, ${s.totalMs}, ${s.bestLapMs}, ${s.lapTimes}, ${s.replay === undefined ? null : JSON.stringify(s.replay)}::jsonb, ${s.ipHash})`;
    },
  };
}

const url = process.env.DATABASE_URL;
const db = url ? neonDb(url) : null;

const handle = (req: Request) => handleScores(req, db, process.env.SCORES_IP_SALT ?? 'kart-racer-3');
export const GET = handle;
export const POST = handle;
