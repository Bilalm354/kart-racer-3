/**
 * The scores table. Mirrors db/migrations/*.sql, in order (a test keeps them
 * the same). api/scores.ts runs these on first use, and they are all
 * "if not exists", so it's safe on every cold start and on an existing table.
 */
export const SCHEMA_STATEMENTS: string[] = [
  `create table if not exists scores (
  id          bigint generated always as identity primary key,
  track_id    text        not null check (char_length(track_id) between 1 and 40),
  name        text        not null check (char_length(name) between 1 and 16),
  total_ms    integer     not null check (total_ms between 1000 and 1800000),
  best_lap_ms integer     not null check (best_lap_ms > 0 and best_lap_ms <= total_ms),
  lap_ms      integer[]   not null,
  replay      jsonb,
  ip_hash     text        not null,
  created_at  timestamptz not null default now()
)`,
  `create index if not exists scores_track_time_idx on scores (track_id, total_ms)`,
  `create index if not exists scores_ip_recent_idx on scores (ip_hash, created_at)`,
  // 0002: times are filed under the rules they were set with (src/sim/ruleset.ts)
  `alter table scores add column if not exists ruleset text`,
  `create index if not exists scores_track_ruleset_time_idx on scores (track_id, ruleset, total_ms)`,
];
