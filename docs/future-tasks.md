# Future tasks

Ideas the owner asked to write down, not built yet. Each needs a plan (and mockups if visual) before building.

## Rocket start gives stored combo boosts

From the toast review (Dec 2026). A **perfect** start should let the player fire an X3, a **good** start an X2 (keep the "PERFECT START!" / "Good start!" toasts). Open questions: does it hand the player stored boosts (2 or 3) right after GO, or fire the combo straight away? Changes the sim, so the ruleset regenerates and boards reset; check `tests/startBoost.test.ts` (mashing must still not help) and Hard vs expert in `tests/raceSim.test.ts`.

## Remove the CPU take-over in live races

From the toast review (Dec 2026). Today a live rival whose phone stops sending poses for 10 s is handed to the AI (`RaceSim.takeOver`, `LiveRaceGlue.feedRival`, `STAND_IN`). The owner wants the feature gone (its toast was already removed). Decide what a dropped rival does instead: freeze and fade out, or stay as a DNF in the results. Touches `liveRace.ts`, `sim/raceSim.ts` (`takeOver`), the e2e live part (the phone drop-out check) and AGENTS.md.

## Remove the Paddock

From the toast review (Dec 2026). Plan to remove the Paddock playground (`docs/paddock-plan.md`): `track/paddock.ts`, `paddock/`, `render/paddockScenery.ts`, the `paddock` theme and music loop, Free drive in Settings, the Paddock option in live practice, `RaceSimOptions.surfaceAt`/`extraWalls`/`openInfield` if nothing else uses them (the Scrapyard uses `extraWalls`), its tests and e2e checks, and the AGENTS.md section. Write a step-by-step plan in `docs/remove-paddock-plan.md` first.
