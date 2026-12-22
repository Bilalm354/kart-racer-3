# Better rivals and driving school plan

From a grilling with the owner (21 Dec 2026). Aim: **players come back**. Audience: friends, recruiters, strangers and the owner alike.

The owner's complaint: nobody to compete with, Hard is too easy for them, and Easy may still be too hard for a casual.

Two releases: **A. racing** (levels, habits, 8 karts, all at once so levels are tuned once), then **B. driving school**.

## Where we start (race-lab, 21 Dec 2026)

- 3 CPUs. Top speed is 87-85% (Easy), 92-89% (Medium), 93-90% (Hard) of the player's. No level chains X2 / X3 (`itemSkill` 0.5 on Hard).
- They already drift on Medium and Hard, and have mild styles (Pip tidy, Rosa wide, Bolt inside), too subtle to notice.
- The lab "expert" wins everything on Medium, and finishes 2nd by 0-1 s on Hard. The owner beats Hard, so they are quicker than the lab expert: don't tune Expert to that bot alone.
- The lab "novice" wins every Easy race. That bot is steadier than a real casual, so it doesn't prove Easy is easy enough.

## A. Racing release (built)

Built 22 Dec 2026. How it works: AGENTS.md, "CPU races". Lab results (`race-lab.ts`): the `casual` bot wins 96% on Easy, by about 2 s; the careful `expert` bot wins ~94% on Medium and next to nothing on Hard; the `owner` bot (tuned to the owner's best board times) wins ~78% on Hard and ~25% on Expert. Rivals: Rosa drifter, Bolt late braker, Juno wide, Moss inside blocker, Tank bumper, Fizz boost hoarder, Pip rocket. No database change was needed (the level isn't stored). To retune: `LEVELS` and each rival's `speed` in `sim/rivals.ts`, then regenerate `trackRules.ts`.

Decided:

- **8 karts** (you + 7 CPUs) in all CPU races: Quick race, Grand Prix and a daily raced from Quick race, at every level. Live races, Time Trial and Rampage don't change.
- **Four levels:** Easy, Medium, Hard (a bit tougher than now) and a new **Expert** above it: full speed, drifts everywhere, X2 / X3 combos. Target: the owner driving well wins about **1 race in 4**.
- **Easy gets easier:** rivals wait for you. They ease off when ahead and make mistakes near the end, so a casual usually wins and the race stays close. Never slower for the player, never shown as an assist.
- **Grid spot by level:** near the front on Easy, middle on Medium, last on Hard and Expert.
- **Driving style only:** no character cards, stories or grudges. The same 7 rivals every race, one obvious habit each:

| Habit | What you see |
|---|---|
| Drifter | slides through every bend |
| Late braker | dives in late, sometimes runs wide |
| Wide | sweeps round the outside |
| Inside blocker | hugs the inside and moves across to defend (two habits merged: 8 habits, 7 CPUs) |
| Bumper | leans on you when alongside |
| Boost hoarder | saves three for a late X3 |
| Rocket | nails the start, then fades |

- **Contact gets rougher each level:** polite on Easy, noticeable on Medium, properly annoying on Hard and Expert.

Defaults picked by the agent, change if wrong: GP points 15/12/10/8/6/4/2/1 for 8 karts (live GP keeps 10/7/5/3); Pip, Rosa and Bolt keep their names, four new short ones join.

Build order (one PR):

1. `sim/rivals.ts`: 7 rivals, 4 levels, habit options on `AiProfile`. Blocking, leaning, hoarding and fading are new behaviour in `RaceSim.driveLike` / `sim/autopilot.ts`: pure, bit-exact, `detMath` only.
2. Use one shared rival-colour list. `[1, 2, 3]` is hard-coded in `replay.ts`, `raceFinish.ts`, `ruleset.ts` and tests, and Rampage uses it too: leave Rampage's fingerprint alone.
3. Player's grid spot from the level (`gridSlot`, needs every CPU's slot set too). It must be the same in `game.ts`, `raceFinish.ts` and `runReplay`, or bot-race posts won't verify and CPU finish times will be wrong.
4. Easy: extend `RaceSim.rubberBand` (today it only shifts speed by -8% / +6%).
5. Expert everywhere a level is listed: `Difficulty`, `BOT_LEVELS` in `scoreRules.ts`, setup's difficulty step (four `.mode-card`s must fit an iPhone SE on its side without scrolling), saved settings, the DB column that stores a bot race's level (check it takes a new value).
6. Tune with `race-lab.ts` (add a faster "owner" bot and a sloppy "casual" bot, print win rates), then ask the owner to play Expert before merging. The 1 in 4 target can only be confirmed by them.
7. Phones: 7 full `KartModel`s may be too many draw calls. Measure, and use `render/crowdKarts.ts` if needed. Check HUD gaps, both maps, results rows and the 8-row GP table on small screens.
8. Tests: each habit measurable (e.g. the wide one's average line), Expert beats the lab expert more often than not, casual bot wins Easy, no pile-up at the first corner, 8 karts always finish. Update `tests/raceSim.test.ts` on purpose, since Hard changes.
9. Regenerate `trackRules.ts`. **Only bot-race rows should retire**: if a track ruleset changes, handling was touched by mistake. Carry the retired rows over as estimates if that rule still applies (AGENTS.md, "Carry old scores over as estimates"). Re-simulating a post now runs 8 karts: check the server time.

## B. Driving school

Decided:

- **Short graded drills:** about 8-10, each 10-30 s on one piece of track, instant retry, 1-3 stars.
- **Drifting and boosting only** (no racing line or racecraft lessons for now).
- **Easy pass, brutal top:** anyone passes in a few tries; three stars should challenge the owner.
- **Stars only at first:** stars and bests saved on the device. No board, no sharing yet.
- **A sixth title card.** The title is a locked look: the owner agreed to the card, but **show a phone mockup of the six cards and get an OK before building** (also a phone on its side and an iPhone SE).

**Owner's answers (22 Dec 2026):** title layout A (slim row at the bottom with the star count); rename "Play a friend" to **Play online**; all nine drills; all open from the start; teach with short prompts as you drive, on the first tries only. Then, while it was being built: "show ghosts / examples too", so every drill has an example ghost beside you and a Watch button.

**Built (22 Dec 2026).** How it works: AGENTS.md, "Driving school". Changes from the draft: First drift is timed and needs one drift over 70% of the bend; Big charge is graded on speed at a line after the bend; Flick on the gap between the two drifts; Rocket start on the average miss over three starts. Not built: a board, sharing. Later that day, on the owner's feedback that three stars was too hard in S-bends, Box run and Rocket start: timed drills give the rocket start for free (it was worth ~0.6 s and nothing said so), and those three limits were eased.

Mockups (22 Dec 2026, A approved): `docs/mockups/school-title.jpg` (A strip under the 2x2, recommended; B Quick race wide; C three small cards) and `school-drills.jpg`, made by `scripts/mockups/school/`. A sixth card pushes the logo under the corner buttons on an upright iPhone 13 in the browser, so every option also tightens the cards on screens up to 760 px tall.

Draft drills (agent's proposal, to confirm with the mockup):

1. First drift: slide round one wide bend
2. Hold the hairpin: drift a tight hairpin without a barrier hit
3. Big charge: leave a corner with the best mini-boost
4. Flick: one drift straight into the other way
5. S-bend run: link four drifts
6. Rocket start: three starts, graded on timing
7. X2, then X3: chain them inside the tap window
8. Box run: collect three and fire an X3 on the right straight
9. Final: drifts and boosts together against the clock

Build order: mockups and OK; `school/drills.ts` (pure: start pose, goal, grading, star limits); `school/schoolGlue.ts` with a Host interface; a `GameMode 'school'`; screens and title card; tests that a lab driver can pass every drill and that three stars is possible but tight; e2e.

Every drill must work with touch alone. School runs post nowhere.

## Not decided

- **Racing real players' ghosts:** the owner liked it as the answer to "nobody to compete with", then chose to leave it for later. Options shown: a pack of about 7 near your pace, or one rival at a time up to #1.
- **Rewards for mastery:** skipped. Options shown: special kart looks, just the medal, unlocks, a badge by your name. Don't lock anything that is free today without asking.
