# Three-lap totals everywhere

Owner's call (Dec 2026): Time Trial and challenges work the same way, by the
3-lap total. Nothing in the game is about a single lap any more.

## Decisions

1. **Challenges** are 3 laps, ranked by total; a tie goes to whoever set it
   first. Unlimited tries (the per-IP rate limit stays). 7 days. You race the
   leader's whole-run ghost.
2. **Race the creator** is 3 laps: the owner's ghost is a full run; any of the
   owner's Time Trials (or challenge runs) can replace it when faster.
3. **One board per track**: best 3-lap total per name from every mode, tagged
   TT / Bots / Online. The Best laps tab is gone. Ghosts only for TT rows.
4. **Ghosts are whole runs** (`GhostLap.lapMs` is the run's total, `laps` its
   lap times): your PB run, board ghosts, friends' ghosts from live races.
5. **HUD**: total race time, PB total (or "To beat" in a challenge / creator
   run), and a +/- split vs the PB run's ghost at each lap. No lap timer, no
   "New best lap!" toast. Results list lap times as splits, no best-lap
   highlight.
6. **Old data**: open 1-lap challenges close (`challenges.laps` = 1 → stale);
   the creator's 1-lap ghosts are ignored until the owner's next run.

## Schema (0006)

- `challenges.laps smallint not null default 1` (new rows 3)
- `challenge_attempts`: drop the `attempt between 1 and 3` check; `lap_ms` now
  holds the run's total
- `creator_ghosts.laps smallint not null default 1` (new rows 3); `lap_ms` holds
  the total
