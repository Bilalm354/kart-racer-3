/**
 * Vercel serverless function: GET /api/scores?track=id and POST /api/scores.
 * The only code that talks to the database. DATABASE_URL comes from the
 * Neon integration in the Vercel Marketplace; without it the endpoint
 * answers 503 and the game keeps scores on the device.
 */
import { handleScores, type Db } from '../src/shared/scoresApi.js';
import { connect } from './_neon.js';
import { SCORE_MODES, type ScoreMode } from '../src/shared/scoreRules.js';
import { pusher } from '../src/shared/pushApi.js';
import { neonPushDb, vapidKeys } from './_pushDb.js';

const asMode = (m: unknown): ScoreMode => ([...SCORE_MODES, 'rampage'] as readonly unknown[]).includes(m) ? (m as ScoreMode) : 'tt';

function neonDb(url: string): Db {
  // creates the tables the first time this function instance runs (idempotent)
  const { sql, ensure } = connect(url);
  return {
    async top(trackId, ruleset, ai, limit) {
      await ensure();
      const rows = await sql`
        select id, mode, name, total_ms, best_lap_ms, created_at, has_replay from (
          select distinct on (lower(name)) id, mode, name, total_ms, best_lap_ms, created_at, replay is not null as has_replay
          from scores
          where track_id = ${trackId} and ruleset = ${ruleset} and (mode <> 'bots' or ai = ${ai})
          order by lower(name), total_ms, created_at
        ) best
        order by total_ms, created_at
        limit ${limit}`;
      return rows.map((r) => {
        const mode = asMode(r.mode);
        return {
          mode,
          // only a Time Trial run re-runs alone, so only those have a ghost
          ...(r.has_replay && mode === 'tt' ? { id: Number(r.id) } : {}),
          name: String(r.name),
          totalMs: Number(r.total_ms),
          bestLapMs: Number(r.best_lap_ms),
          createdAt: new Date(r.created_at as string).toISOString(),
        };
      });
    },
    async topPoints(trackId, ruleset, limit) {
      await ensure();
      const rows = await sql`
        select name, score, created_at from (
          select distinct on (lower(name)) name, score, created_at
          from scores
          where track_id = ${trackId} and ruleset = ${ruleset} and score is not null
          order by lower(name), score desc, created_at
        ) best
        order by score desc, created_at
        limit ${limit}`;
      return rows.map((r) => ({
        mode: 'rampage' as const,
        name: String(r.name),
        score: Number(r.score),
        totalMs: 90_000,
        bestLapMs: 90_000,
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
    async bestOf(trackId, ruleset, name) {
      await ensure();
      const rows = await sql`select min(total_ms)::int as best from scores where track_id = ${trackId} and ruleset = ${ruleset} and lower(name) = lower(${name})`;
      const best = rows[0]?.best;
      return best === null || best === undefined ? null : Number(best);
    },
    async rename(trackId, ruleset, from, to, ipHash, replay) {
      await ensure();
      await sql`
        update scores set name = ${to}
        where track_id = ${trackId} and ruleset = ${ruleset} and name = ${from}
          and (ip_hash = ${ipHash} or replay = ${JSON.stringify(replay ?? null)}::jsonb)`;
    },
    async countSince(ipHash, since) {
      await ensure();
      const rows = await sql`select count(*)::int as n from scores where ip_hash = ${ipHash} and created_at > ${since.toISOString()}`;
      return Number(rows[0]?.n ?? 0);
    },
    async insert(s) {
      await ensure();
      await sql`
        insert into scores (track_id, ruleset, mode, ai, name, total_ms, best_lap_ms, lap_ms, replay, ip_hash, score)
        values (${s.trackId}, ${s.ruleset}, ${s.mode}, ${s.ai}, ${s.name}, ${s.totalMs}, ${s.bestLapMs}, ${s.lapTimes}, ${s.replay === undefined ? null : JSON.stringify(s.replay)}::jsonb, ${s.ipHash}, ${s.score ?? null})`;
    },
  };
}

const url = process.env.DATABASE_URL;
const db = url ? neonDb(url) : null;

const keys = vapidKeys();
const push = url && keys ? pusher(neonPushDb(url), keys) : null;

const handle = (req: Request) => handleScores(req, db, process.env.SCORES_IP_SALT ?? 'kart-racer-3', undefined, push);
export const GET = handle;
export const POST = handle;
