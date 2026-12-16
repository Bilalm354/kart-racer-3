/** Neon side of src/shared/pushApi.ts (files starting with _ are not routes). */
import type { PushDb, PushSub } from '../src/shared/pushApi.js';
import type { VapidKeys } from '../src/shared/webPush.js';
import { connect } from './_neon.js';

export function neonPushDb(url: string): PushDb {
  const { sql, ensure } = connect(url);
  return {
    async save(s) {
      await ensure();
      await sql`
        insert into push_subs (endpoint, track_id, ruleset, name, total_ms, p256dh, auth, ip_hash)
        values (${s.endpoint}, ${s.trackId}, ${s.ruleset}, ${s.name}, ${s.totalMs}, ${s.p256dh}, ${s.auth}, ${s.ipHash})
        on conflict (endpoint, track_id) do update set
          ruleset = excluded.ruleset, name = excluded.name, total_ms = excluded.total_ms,
          p256dh = excluded.p256dh, auth = excluded.auth, ip_hash = excluded.ip_hash, created_at = now()`;
    },
    async countSince(ipHash, since) {
      await ensure();
      const rows = await sql`select count(*)::int as n from push_subs where ip_hash = ${ipHash} and created_at > ${since.toISOString()}`;
      return Number(rows[0]?.n ?? 0);
    },
    async remove(endpoint, trackId) {
      await ensure();
      await sql`delete from push_subs where endpoint = ${endpoint} and track_id = ${trackId}`;
    },
    async passed(trackId, ruleset, name, totalMs, prevMs, quietSince, limit) {
      await ensure();
      // the subscriber's best is their board time if they posted again since subscribing
      const rows = await sql`
        select * from (
          select p.endpoint, p.track_id, p.ruleset, p.name, p.p256dh, p.auth, p.notified_at,
            least(p.total_ms, coalesce((select min(s.total_ms) from scores s
              where s.track_id = p.track_id and s.ruleset = p.ruleset and lower(s.name) = lower(p.name)), p.total_ms)) as best
          from push_subs p
          where p.track_id = ${trackId} and p.ruleset = ${ruleset} and lower(p.name) <> lower(${name})
            and (p.notified_at is null or p.notified_at < ${quietSince.toISOString()})
        ) subs
        where best > ${totalMs} and (${prevMs}::int is null or best <= ${prevMs}::int)
        order by best
        limit ${limit}`;
      return rows.map((r): PushSub => ({
        endpoint: String(r.endpoint),
        trackId: String(r.track_id),
        ruleset: String(r.ruleset),
        name: String(r.name),
        totalMs: Number(r.best),
        p256dh: String(r.p256dh),
        auth: String(r.auth),
      }));
    },
    async markNotified(endpoints, trackId, at) {
      await ensure();
      await sql`update push_subs set notified_at = ${at.toISOString()} where track_id = ${trackId} and endpoint = any(${endpoints})`;
    },
  };
}

/** VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY (base64url), or null: push is off. */
export function vapidKeys(): VapidKeys | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: process.env.VAPID_SUBJECT?.trim() || 'https://kart-racer-3.vercel.app' };
}
