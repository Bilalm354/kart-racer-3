/**
 * The scores, challenge and creator tables. Mirrors db/migrations/*.sql, in order (a test keeps them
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
  // 0003: async challenges (src/shared/challengesApi.ts)
  `create table if not exists challenges (
  code         text        primary key check (code ~ '^[A-Z]{4}$'),
  track_id     text        not null check (char_length(track_id) between 1 and 40),
  ruleset      text        not null,
  creator_name text        not null check (char_length(creator_name) between 1 and 16),
  creator_hash text        not null,
  ip_hash      text        not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null
)`,
  `create index if not exists challenges_ip_recent_idx on challenges (ip_hash, created_at)`,
  `create table if not exists challenge_attempts (
  id          bigint generated always as identity primary key,
  code        text        not null references challenges (code) on delete cascade,
  name        text        not null check (char_length(name) between 1 and 16),
  device_hash text        not null,
  attempt     smallint    not null check (attempt between 1 and 3),
  lap_ms      integer     not null check (lap_ms between 1000 and 1800000),
  replay      jsonb       not null,
  ghost       jsonb,
  ip_hash     text        not null,
  created_at  timestamptz not null default now(),
  unique (code, device_hash, attempt)
)`,
  `create index if not exists challenge_attempts_ip_recent_idx on challenge_attempts (ip_hash, created_at)`,
  // 0004: race the creator (src/shared/creatorApi.ts)
  `create table if not exists creator_ghosts (
  track_id   text        not null check (char_length(track_id) between 1 and 40),
  ruleset    text        not null,
  lap_ms     integer     not null check (lap_ms between 1000 and 1800000),
  replay     jsonb       not null,
  ghost      jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (track_id, ruleset)
)`,
  `create table if not exists creator_pings (
  id          bigint generated always as identity primary key,
  code        text        not null,
  device_hash text        not null,
  ip_hash     text        not null,
  created_at  timestamptz not null default now()
)`,
  `create index if not exists creator_pings_recent_idx on creator_pings (created_at)`,
  // 0005: laps from bot and online races share the board, ranked by best lap
  `alter table scores add column if not exists mode text not null default 'tt'`,
  `alter table scores add column if not exists ai text`,
  `create index if not exists scores_track_ruleset_lap_idx on scores (track_id, ruleset, best_lap_ms)`,
  // 0006: challenges and the creator race 3 laps, ranked by total; no cap on tries
  `alter table challenges add column if not exists laps smallint not null default 1`,
  `alter table challenge_attempts drop constraint if exists challenge_attempts_attempt_check`,
  `alter table creator_ghosts add column if not exists laps smallint not null default 1`,
  // 0007: phone push when someone beats your daily time (src/shared/pushApi.ts)
  `create table if not exists push_subs (
  endpoint    text        not null check (char_length(endpoint) between 10 and 600),
  track_id    text        not null check (char_length(track_id) between 1 and 40),
  ruleset     text        not null,
  name        text        not null check (char_length(name) between 1 and 16),
  total_ms    integer     not null check (total_ms between 1000 and 1800000),
  p256dh      text        not null,
  auth        text        not null,
  ip_hash     text        not null,
  created_at  timestamptz not null default now(),
  notified_at timestamptz,
  primary key (endpoint, track_id)
)`,
  `create index if not exists push_subs_board_idx on push_subs (track_id, ruleset, total_ms)`,
  `create index if not exists push_subs_ip_recent_idx on push_subs (ip_hash, created_at)`,
  // 0008: Rampage boards rank points (src/shared/scoreRules.ts validateRampage)
  `alter table scores add column if not exists score integer`,
  `create index if not exists scores_track_ruleset_score_idx on scores (track_id, ruleset, score desc)`,
];
