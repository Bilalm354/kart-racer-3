# Future tasks

Ideas the owner asked to write down, not built yet. Each needs a plan (and mockups if visual) before building.

## Rocket start gives stored combo boosts

From the toast review (Dec 2026). A **perfect** start should let the player fire an X3, a **good** start an X2 (keep the "PERFECT START!" / "Good start!" toasts). Open questions: does it hand the player stored boosts (2 or 3) right after GO, or fire the combo straight away? Changes the sim, so the ruleset regenerates and old scores need carrying over (AGENTS.md, "Carry old scores over as estimates"); check `tests/startBoost.test.ts` (mashing must still not help) and Hard vs expert in `tests/raceSim.test.ts`.

## Remove the CPU take-over in live races

From the toast review (Dec 2026). Today a live rival whose phone stops sending poses for 10 s is handed to the AI (`RaceSim.takeOver`, `LiveRaceGlue.feedRival`, `STAND_IN`). The owner wants the feature gone (its toast was already removed). Decide what a dropped rival does instead: freeze and fade out, or stay as a DNF in the results. Touches `liveRace.ts`, `sim/raceSim.ts` (`takeOver`), the e2e live part (the phone drop-out check) and AGENTS.md.

## Remove the Paddock

From the toast review (Dec 2026). Plan to remove the Paddock playground (`docs/paddock-plan.md`): `track/paddock.ts`, `paddock/`, `render/paddockScenery.ts`, the `paddock` theme and music loop, Free drive in Settings, the Paddock option in live practice, `RaceSimOptions.surfaceAt`/`extraWalls`/`openInfield` if nothing else uses them (the Scrapyard uses `extraWalls`), its tests and e2e checks, and the AGENTS.md section. Write a step-by-step plan in `docs/remove-paddock-plan.md` first.

## Estimated scores

The rule is in AGENTS.md ("Carry old scores over as estimates"), including when to stop: **5 real user times on the boards**. Build this with the next change that retires scores, and skip it if that limit is already reached. Today old rows stay in the database but stop showing, because boards only list the current ruleset.

- **Script** (`scripts/carry-scores.ts`): count real user times first and refuse at 5 or more. Run the same scripted driver on the old commit and the new one for the ratio (3-lap time per track, points for Rampage; All tracks is the sum of its tracks). For an AI-only change, compare the player's time in the bot race. Dry run by default: print old and new per row, names masked. Write only after the owner's OK.
- **Rows:** insert one new row per player (their best) under the new ruleset / `ai`, with no replay, and leave the original alone. Needs a migration for an "estimated" marker (`scores` has none). Safe to run twice.
- **Board:** show an "Est." tag, and let any real run under the current rules replace that name's estimate. `Db.top` / `topPoints` keep the best row per name, so today a faster estimate would hide a slower real run.
- **Not carried over:** ghosts, challenges and the creator's runs (they need a replay that works under the new rules), and personal bests saved on a player's device.
- Update README's line about times being filed under a ruleset when this ships.
