# Grand Prix cups

More Grand Prix to win, like Mario Kart: fixed cups of 4 tracks with a trophy for each difficulty. The owner stops playing because of "same tracks" and "nothing left to beat", and likes winning about 3 in 4.

Status: planned, mockups made (27 Dec 2026), waiting for the owner's OK. Not started. Mockups: `docs/mockups/cups.jpg` (`node scripts/mockups/cups.mjs <dir>` redraws the frames).

## Agreed with the owner

- Fixed cups with trophies, not the older Ranked Cups idea (random tracks with a rank): Climb already covers random tracks that get harder.
- 3 new cups of 4 tracks (12 new tracks), plus today's Grand Prix as the Classic Cup.
- Every cup is open from the start.

## Proposed

- **Where:** Quick race > the Grand Prix tile > a new cup step > difficulty > Play. The title screen and the track cards don't change (locked looks).
- **Race:** as the Grand Prix now: 4 races, 3 laps, 7 CPU karts, 15/12/10/8/6/4/2/1 points.
- **Trophies:** 1st overall gold, 2nd silver, 3rd bronze, one per cup and difficulty (16). The best is kept, on this device only.
- **Results after race 4:** the trophy, the final points, then Next cup.
- **Cup tracks are only in cups at first:** no Time Trial, Random, online or shared board for them, and All tracks keeps its four.

## Candidate tracks

`docs/cup-tracks.json`: full layouts, picked from 260 generated ones for distinct shapes, so a generator change can't move them. Every one passed the daily rules, and drifting saves about 8-12% of a lap for the autopilot.

| Cup | Tracks |
|---|---|
| Coast | Clover Hook, Maple Run, Vine Cross, Shell Bay |
| Ember | Palm Cove, Red Mesa, Amber Woods, Lava Fork |
| Summit | Canopy Bend, Echo Gorge, Crater Coil, Frost Peak |

They are all about 1000-1150 m with no turn under 30 m radius, so the risk is that they feel alike. Before shipping, drive each one, swap weak ones, and consider hand-tuning one signature corner per track.

## Build order

1. `src/track/cups.ts`: the cups and tracks as data, kept out of `TRACKS` (that list drives boards, All tracks, Random and live races). Pure, no three.js. Hold every cup track to `tests/track.test.ts`.
2. `scripts/race-lab.ts` over the cup tracks: the `owner` stand-in should win about 3 in 4 on Hard, as on today's tracks; all 8 karts finish.
3. `GrandPrix` takes a cup; `Game.startGrandPrix(cup)`. `Game.selectTrack` saves the track as `Settings.trackId`: a cup track must not be saved, as with a daily. Results must not post or show a board (`BoardFlow.boardRun`).
4. Cup step in `ui/setupFlow.ts`, trophies in their own module (`ui/trophies.ts`, `storage.ts`), results. Must fit a phone on its side and an iPhone SE.
5. Unit tests (cup data, trophies, points), e2e `ONLY=gp` through a new cup and the cup step in `landscapeMenus`, then the full smoke test.

The track step already scrolls on an iPhone 13, and the Daily row shows under its pinned buttons: worth fixing while in there.
