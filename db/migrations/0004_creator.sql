-- Race the creator (docs/multiplayer-plan.md, phase 2). The owner's best
-- 1-lap run per track and ruleset, uploaded from the device that holds
-- CREATOR_KEY and re-simulated before it is stored, and a log of the Discord
-- pings sent to the owner (for the rate limits). Safe to re-run.

create table if not exists creator_ghosts (
  track_id   text        not null check (char_length(track_id) between 1 and 40),
  ruleset    text        not null,
  lap_ms     integer     not null check (lap_ms between 1000 and 1800000),
  -- input replay (src/sim/replay.ts) and the ghost the server recorded from it
  replay     jsonb       not null,
  ghost      jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (track_id, ruleset)
);

create table if not exists creator_pings (
  id          bigint generated always as identity primary key,
  code        text        not null,
  -- salted SHA-256 of the visitor's random device id and IP
  device_hash text        not null,
  ip_hash     text        not null,
  created_at  timestamptz not null default now()
);

create index if not exists creator_pings_recent_idx on creator_pings (created_at);
