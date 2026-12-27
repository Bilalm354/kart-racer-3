# Climb

Something to play for a long time alone: a run of races that keep getting harder. Replaces Knockout (27 Dec 2026: the owner didn't like it) and the Ranked Cups that were planned after it.

Status: built (27 Dec 2026).

## Agreed with the owner

- Each race is on a fresh generated track against the 7 CPU rivals: Easy, Medium, Hard, Expert, then harder every race (Expert +1, +2...).
- 3 laps. Finish in the top 3 to go on.
- One retry a run: the same race, on the same track. The next miss ends the run.
- It takes Knockout's title card; Knockout is gone.

## Decided while building

- The score is races cleared, kept on this device only: tracks differ every run, so there is no shared board.
- No Restart mid-race: it would be a free retry.
- The ladder between races waits for a tap (a run is several minutes), with Menu as the way out. Your best is saved as you go.
- On the last lap, outside the top 3, a red pill names the kart to catch.

## How far people get

`npx tsx scripts/climb-lab.ts` (10 runs each): someone who never drifts clears Easy and stops at Medium; a clean drifter stops at Hard; a driver at the owner's level clears 3 to 6 races, about 7 minutes a run.

If beginners stop at race 2 too often, the fix is a gentler Medium step for this mode only, not a change to Quick race's levels.
