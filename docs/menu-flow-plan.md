# Menu flow: four title cards, track first, no mode toggle

Agreed with the owner on 16-17 Dec 2026 (mockup: `docs/mockups/menu-flow.png`). Built in one PR.

## What changed

- **Title:** four cards: Daily track (yellow, 1 lap; shorter dailies from 18 Dec, `docs/daily-v3-handoff.md`), Quick race, Time Trial, Play a friend online.
- **Words:** "AI karts" / "Bots" became "CPU" everywhere on screen. "Dare your friends" is gone from the Daily card and its rival note. Share messages still say "Think you can beat it?" (not asked to change).
- **No Race / Time Trial toggle.** The title card picks the mode.
- **Order:** track → kart → difficulty (Quick race: three cards, then Play) or board (Time Trial, then Play).
- **Quick race track step:** 2x2 tracks, Grand Prix + Random, then a Daily row (◀ day ▶) that races any open day's daily vs 3 CPU karts, 3 laps. Those races post to no board (decided: no 3-lap daily board).
- **Time Trial track step:** 2x2 tracks, All tracks + Random. No Daily row (the title's Daily card is the daily Time Trial).

## Decided against

- A trophy on each track card opening its board (owner: bad idea).
- Hiding Time Trial: first asked, then kept as a title card.
- A separate board for 3-lap CPU dailies.
- A Leaderboards button on the title.

## Open

- Per-track boards still mix TT / CPU / Online rows. Owner: decide later.
