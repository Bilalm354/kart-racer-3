-- Async challenges (docs/multiplayer-plan.md, phase 1). A challenge is a
-- 4-letter code on one track, locked to the ruleset it was made under, open
-- for 7 days. Each device gets 3 attempts of 1 lap; only api/challenges/* writes
-- here, after re-simulating the attempt's replay. Safe to re-run.

create table if not exists challenges (
  code         text        primary key check (code ~ '^[A-Z]{4}$'),
  track_id     text        not null check (char_length(track_id) between 1 and 40),
  ruleset      text        not null,
  creator_name text        not null check (char_length(creator_name) between 1 and 16),
  -- salted SHA-256 of the creator's random device id, and of their IP (rate limit)
  creator_hash text        not null,
  ip_hash      text        not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null
);

create index if not exists challenges_ip_recent_idx on challenges (ip_hash, created_at);

create table if not exists challenge_attempts (
  id          bigint generated always as identity primary key,
  code        text        not null references challenges (code) on delete cascade,
  name        text        not null check (char_length(name) between 1 and 16),
  device_hash text        not null,
  attempt     smallint    not null check (attempt between 1 and 3),
  lap_ms      integer     not null check (lap_ms between 1000 and 1800000),
  -- input replay (src/sim/replay.ts) and the ghost the server recorded from it
  replay      jsonb       not null,
  ghost       jsonb,
  ip_hash     text        not null,
  created_at  timestamptz not null default now(),
  unique (code, device_hash, attempt)
);

create index if not exists challenge_attempts_ip_recent_idx on challenge_attempts (ip_hash, created_at);
