# Daily track plan

Grilled with the owner on 2026-12-16. Replaces menu-plan phase 5 (no 5 laps, no "no boost boxes", no weekly track).

## Decided

- **One new track every UTC day**, generated from the date: every player and the server get the same one.
- **Stitched real corners:** the layout is built from a pool of corner pieces inspired by famous ones (a Loews-style hairpin, a Maggotts-style sweep, a Parabolica-style long right, an Eau Rouge-style flick...) joined by straights, then closed by solving two straights (as `track-lab.ts` does today).
- **At most 1 hairpin.** Other constraints, checked by the generator and a test over many dates: closes, min corner radius > `width/2 + verge`, one straight long enough to boost, no barrier on the road, the autopilot finishes, drifting beats never drifting. A seed that fails is re-rolled deterministically (seed + n).
- **1-lap sprint, ~40 s** (about 800 m).
- **Unlimited tries**, best time counts.
- **Entry:** a Daily tile on the Time Trial setup's track step (title stays at 3 cards). It goes to the board step like a normal track.
- **Board per day** (`trackId: daily-YYYY-MM-DD`), verified server-side like Time Trial; the server rebuilds the track from the date, never trusts the client, refuses future dates. Ruleset = the generated track's fingerprint, computed at runtime (it can't live in the generated `trackRules.ts`).
- **Archive:** every day since launch, each with its board still open. Day PBs in localStorage, separate from track PBs.
- **Corner names:** listed on the board step under the map ("Today: Loews-style hairpin, Maggotts sweep...") and a small callout as you reach each one while racing.
- **After a run:** Wordle-style share card ("Kart Racer daily 16 Dec: 0:41.2, #3" + link), ghost of the next rung, Challenge a friend.
- **Themes:** random from the 4 existing plus 3 new ones, Beach coast, Volcano, Autumn forest (scenery in `render/<theme>Scenery.ts`, music in `audio/music.ts`, palette lighting).

## Tickets

1. **Generator** (`src/track/daily.ts`, pure, `detMath`, seeded PRNG, no `Math.random`): date → layout + theme + named corners. Tests: stable per date, every constraint over 365 dates, generation time OK on a phone.
2. **Sim + server:** daily ruleset at runtime, `verifyReplay` with 1 lap, `scoresApi` accepts `daily-*` (date ≤ today UTC, since launch), caching the generated track per date on the server.
3. **UI:** Daily tile, board step with corner list, archive picker, corner callouts, share card, next-rung ghost, Challenge a friend (challenges need a 1-lap variant for dailies or are filed by trackId; decide in the build).
4. **Themes:** Beach coast, Volcano, Autumn forest. Can ship after 1-3 (dailies use the 4 existing themes until then).
5. **e2e:** Daily tile → board → race → share card, an archive day, axe on the new screens.

Two sessions: tickets 1, 2, 3, 5 first, then 4.

## Built (Dec 2026): tickets 1, 2, 3, 5

Decided in the build:
- **Length:** ~40 s at kart speeds is ~1150-1550 m, not 800 m (800 m is a ~22 s lap). Time won over metres.
- **Constraints in the generator,** sims included (an autopilot lap must finish inside the barriers, drifting must beat grip by ≥1%: dailies have at most one hairpin, so 2% like the fixed tracks rejected too many). 20-100 ms a day in Node.
- **Challenge a friend is not offered on dailies** (challenges are 3 laps of a fixed track); the share card does that job. Creator runs skip dailies too.
- **Archive picker:** a select of every day (newest first) on the daily's board step.
- **Corner callouts:** the corner's name as a toast ~35 m before it.
- Themes: the 4 existing ones until ticket 4.

## Built (17 Dec 2026): ticket 4

Beach coast, Volcano, Autumn forest, from 18 Dec (v3 days only; past days keep their theme). Each day's theme is one of all seven, picked from a hash of the date.
