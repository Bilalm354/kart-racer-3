-- Challenges and the creator's ghosts race 3 laps, ranked by total, with no
-- cap on tries. lap_ms in challenge_attempts and creator_ghosts now holds the
-- run's total. Rows made before this (laps = 1) are closed / ignored.
alter table challenges add column if not exists laps smallint not null default 1;
alter table challenge_attempts drop constraint if exists challenge_attempts_attempt_check;
alter table creator_ghosts add column if not exists laps smallint not null default 1;
