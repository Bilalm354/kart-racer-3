-- Phone push when someone beats your daily time (src/shared/pushApi.ts): one
-- browser subscription per endpoint and daily, with the name and time posted.
create table if not exists push_subs (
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
);
create index if not exists push_subs_board_idx on push_subs (track_id, ruleset, total_ms);
create index if not exists push_subs_ip_recent_idx on push_subs (ip_hash, created_at);
