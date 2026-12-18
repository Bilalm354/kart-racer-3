-- Rampage boards rank points, highest first, apart from the 3-lap time boards
-- (src/shared/scoreRules.ts validateRampage). Their rows keep the run's length
-- (90 s) in the time columns, so the existing checks hold.
alter table scores add column if not exists score integer;
create index if not exists scores_track_ruleset_score_idx on scores (track_id, ruleset, score desc);
