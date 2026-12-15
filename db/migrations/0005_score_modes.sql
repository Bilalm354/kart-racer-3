-- Laps from races against the bots and online races share the board with
-- Time Trial, ranked by best lap. mode: tt | bots | online. ai: the bots'
-- fingerprint for a bot race, so retuning the AI retires those rows only.
alter table scores add column if not exists mode text not null default 'tt';
alter table scores add column if not exists ai text;
create index if not exists scores_track_ruleset_lap_idx on scores (track_id, ruleset, best_lap_ms);
