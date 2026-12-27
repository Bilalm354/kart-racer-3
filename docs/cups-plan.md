# Grand Prix cups

More Grand Prix to win, like Mario Kart: fixed cups of 4 tracks with a trophy for each difficulty. The owner stops playing because of "same tracks" and "nothing left to beat", and likes winning about 3 in 4.

Status: built (27 Dec 2026). Mockups: `docs/mockups/cups.jpg`.

## Agreed with the owner

- Fixed cups with trophies, not the older Ranked Cups idea (random tracks with a rank): Climb already covers random tracks that get harder.
- 3 new cups of 4 tracks (12 new tracks), plus today's Grand Prix as the Classic Cup.
- Every cup is open from the start.
- The new tracks are raced in cups only for now: no single races, Random, Time Trial, online or board.
- Restarting a race mid-cup is allowed, as before.

## How it works

- Quick race > Grand Prix > pick a cup > difficulty. 4 races, 3 laps, 7 CPU karts, the same points as before.
- 1st overall is gold, 2nd silver, 3rd bronze, one per cup and difficulty (16), kept on this device.

## Tracks

`src/track/cups.ts`, picked from 260 generated layouts for distinct shapes.

| Cup | Tracks |
|---|---|
| Coast | Clover Hook, Maple Run, Vine Cross, Shell Bay |
| Ember | Palm Cove, Red Mesa, Amber Woods, Lava Fork |
| Summit | Canopy Bend, Echo Gorge, Crater Coil, Frost Peak |

In simulation the stand-in for the owner's level wins about 2 in 3 single races on Hard and 17 of 18 new cups, and gold in 7 of 18 on Expert (Classic: 2 of 6).

## Still open

- They are all about 1000-1150 m with no turn under 30 m radius, so some may feel alike. Swap or hand-tune the ones the owner finds dull. Nothing is stored per track, so changing one is safe.
- Ideas: race the cup tracks singly, a live cup, a Share button on a gold.
