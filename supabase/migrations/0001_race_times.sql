-- Global leaderboard for Kart Racer.
-- Anyone can read times and insert a time; nobody can edit or delete through the API.

create table if not exists public.race_times (
  id bigint generated always as identity primary key,
  track_id text not null check (char_length(track_id) between 1 and 40),
  player_name text not null check (char_length(player_name) between 1 and 16),
  total_ms integer not null check (total_ms between 10000 and 3600000),
  best_lap_ms integer not null check (best_lap_ms between 3000 and 1200000),
  created_at timestamptz not null default now(),
  constraint best_lap_not_longer_than_race check (best_lap_ms <= total_ms)
);

create index if not exists race_times_track_total_idx on public.race_times (track_id, total_ms);

alter table public.race_times enable row level security;

drop policy if exists "race times are public" on public.race_times;
create policy "race times are public"
  on public.race_times for select
  to anon, authenticated
  using (true);

drop policy if exists "anyone can post a time" on public.race_times;
create policy "anyone can post a time"
  on public.race_times for insert
  to anon, authenticated
  with check (true);
