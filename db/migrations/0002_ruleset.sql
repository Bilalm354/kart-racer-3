-- Times are filed under the ruleset they were set with (src/sim/ruleset.ts):
-- a fingerprint of the track, the handling and the sim. When it changes, old
-- times stop being listed but stay in the table. Safe to re-run.

alter table scores add column if not exists ruleset text;
create index if not exists scores_track_ruleset_time_idx on scores (track_id, ruleset, total_ms);
