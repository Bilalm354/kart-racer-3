# Knockout, then Ranked Cups

Goal: something to play for hours alone. The daily is over in 30 s, four tracks run out, and there are few players online, so both modes are solo against CPU karts on generated tracks.

Status: planned, mockups made, **not approved or built yet**.

## 1. Knockout (first)

Agreed with the owner (27 Dec 2026):

- 8 karts on a generated track. Every lap, last place is out.
- After each lap everyone lines up again in reverse order: the lap's winner starts last.
- Last kart standing wins the round and goes straight to the next: a new track, 8 quicker karts. The run ends when you're knocked out.
- No upgrades, second chances or extra bumping in the first version.

A round is 7 laps of about 30 s, so about 4 minutes with the restarts.

Open (ask the owner):

- **Coasting:** a reverse grid rewards finishing second to last (safe, and a front start next lap). Suggested: score a point per kart beaten each lap, so winning laps is what climbs the board.
- **Title card:** a seventh card changes the title screen, a locked look (DESIGN.md).
- Whether everyone gets the same tracks in the same order (a fair board) or fresh ones each run.

To check when building: tracks come from `generateDaily` (`track/daily.ts`) with its own seeds, never through `SAVED_DAILIES`; the time to build a track between rounds on a phone; `cpuRace` levels need a scale past Expert; a board needs the server to re-run a whole run.

## 2. Ranked Cups (after)

- Cups of 4 races, 3 laps each, on fresh generated tracks against the 7 CPU rivals, about 6 minutes.
- Good results raise your rank, bad ones lower it. Another cup is always one tap away.
- Suggested: rivals get quicker with each rank, set before the race (no rubber banding). The owner was unsure. The feel to aim for is their Mario Kart one: winning about 3 in 4.

## Dropped

Unlockable kart looks (the owner isn't interested), attack items, longer dailies, a ladder against other players (too few players).
