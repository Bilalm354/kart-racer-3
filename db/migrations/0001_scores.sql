-- Kart Racer 3 leaderboard (Postgres / Neon).
-- Only api/scores.ts talks to this table; the browser never sees DATABASE_URL.
-- The API applies this itself on first use (src/shared/schema.ts); run it by hand only if you prefer:
-- (or paste into the Neon console's SQL Editor). Safe to re-run.

create table if not exists scores (
  id          bigint generated always as identity primary key,
  track_id    text        not null check (char_length(track_id) between 1 and 40),
  name        text        not null check (char_length(name) between 1 and 16),
  total_ms    integer     not null check (total_ms between 1000 and 1800000),
  best_lap_ms integer     not null check (best_lap_ms > 0 and best_lap_ms <= total_ms),
  lap_ms      integer[]   not null,
  -- input replay (src/sim/replay.ts): lets a time be re-simulated and checked later
  replay      jsonb,
  -- salted SHA-256 of the client IP, for rate limiting; never the IP itself
  ip_hash     text        not null,
  created_at  timestamptz not null default now()
);

create index if not exists scores_track_time_idx on scores (track_id, total_ms);
create index if not exists scores_ip_recent_idx on scores (ip_hash, created_at);
