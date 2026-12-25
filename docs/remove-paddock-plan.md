# Remove the Paddock

The owner asked for the Paddock (`docs/paddock-plan.md`) to go (toast review, Dec 2026). Must hold: no replay, ghost, personal best or board row stops working. The Paddock never had a board or a ruleset, so nothing of the player's is lost except its mini game bests, which lived on the device.

## Decisions

- **Practice in a live lobby stays**, on the four race tracks. Friends on the same track still show.
- **Free drive goes** from Settings: it only opened the Paddock. Time Trial is the solo drive.
- `extraWalls` stays: a generic track option, tested on the Scrapyard. `openInfield` and `surfaceAt` go: only the Paddock used them.
- An older game still open in a room may send `practice: 'paddock'`. The room relays any map id, and this game only shows friends on its own map, so they just don't appear.

## Steps

1. Delete `src/track/paddock.ts`, `src/paddock/`, `src/render/paddockScenery.ts`, `tests/paddock.test.ts`, `tests/paddockGames.test.ts`.
2. `game.ts`: drop `PaddockGlue` and its calls (world, sim surface, tick, jump view, camera dip, render), the `no-timing` class and the wrong-way and stuck exceptions. `startPractice` takes a race track only.
3. Sim and tracks: remove `RaceSimOptions.surfaceAt`, `TrackDef.openInfield`, the `paddock` theme.
4. Live: `liveFlow.ts` lists only the race tracks for practice; remove `PRACTICE_MAP`.
5. UI: `#paddock-hud`, the Free drive button and their styles. How to play keeps the row beside Done.
6. Music: the `paddock` song and the `soft` drums only it used.
7. e2e: drop the Paddock run, practise on a track in the live part.
8. Docs: AGENTS.md, README.md, `docs/future-tasks.md`; mark `docs/paddock-plan.md` as removed.

## Checks

- `npx tsx scripts/gen-track-rules.ts` must leave `src/shared/trackRules.ts` **unchanged**. If any fingerprint moves, stop and ask the owner: it would retire scores.
- lint, typecheck, tests, build; e2e `menus`, `landscape` (Settings must still fit a phone on its side), `drive`, `live`.
