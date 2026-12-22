# Rampage plan (takedown mode)

A new mode about wrecking CPU karts, not racing them. Inspired by the takedown genre; our own name, look and rules. Decided with the owner (17 Dec 2026):

- **Format:** Rampage. A 90 s run on its own track, **Scrapyard** (below). Score = takedowns. One board.
- **Takedown:** shunt a rival into a barrier (or hit them hard enough to spin them) and they wreck. Wrecks tumble, smoke, then respawn.
- **Targets:** 8 CPU karts spread round the track. A wrecked kart respawns ~2 s later, ahead of you, so there's always someone to hit.
- **Feel:** a short slow-mo (0.6 s) on each takedown, the kart tumbles, TAKEDOWN! callout. The run keeps flowing.
- **Reward:** each takedown fills one stored boost (max 3, as now). Takedowns within 5 s of each other chain: x2, x3 (score per takedown = chain level, capped x3).
- **Entry:** a fifth title card, **Rampage**. The title is a locked look, so this is the owner's call (made here); card style copies the others.
- **Board:** global, verified by replay like Time Trial.
- **Not in v1:** live/online rampage, the Paddock, the daily, the four race tracks, being taken down yourself.

## The track: Scrapyard

A Rampage-only track (`track/scrapyard.ts`), not in `TRACKS`, so it has no 3-lap board, ruleset of its own (`rampageRuleset`). A layout loop with walls everywhere you'd want to shove someone:

- **~1000 m pinch-point loop**, normal width (20 m) on the straights, so two karts fit side by side and you can line one up.
- **3 pinch points** where the road narrows to ~12 m between tyre walls for ~40 m (needs a per-segment width in `TrackPath` / `walls.ts`, or extra wall capsules like the Paddock's `extraWalls`: prefer extra walls, no change to shared track code). Rivals bunch up there.
- **Wall-lined sweepers** (radius 40-60 m), barrier close on the outside: a side shove mid-corner ends in the wall. One hairpin only (rivals slow down there, easy targets), no long straight over 120 m.
- **Boost boxes** before each pinch point, so you arrive with a ram ready.
- Checks: closes, no barrier on the road, autopilot lap inside the barriers (normal track tests, run on this track only), and `rampage-lab` shows the aggressive bot scores more here than on Meadow Loop.
- **Theme `scrapyard`:** rusty orange and grey palette, stacks of crushed cars and tyre walls as scenery (primitives, instanced), a crane or two, a magnet over the start, gritty drum loop in `audio/music.ts`. Tyre-wall barriers instead of the normal ones.

## Rules (all in the sim, pure and bit-exact)

`sim/rampage.ts`, used by `RaceSim` through a `rampage` option (no change to normal races, so their ruleset stays put unless the shared code moves; regen anyway).

- **Run:** 90 s of sim steps after GO (`RAMPAGE.seconds`), no laps or finish line. Countdown and rocket start as usual. Boxes on.
- **Contact** already exists (`collideKarts`, `KART_CONTACT`). On a kart-kart hit we note who hit whom (`lastHitBy`, `lastHitAt`, closing speed).
- **Takedown** when a rival, within `RAMPAGE.creditWindow` (0.8 s) of a hit from you:
  - hits a barrier at > `RAMPAGE.wallSpeed` m/s into the wall, or
  - took a hit with closing speed > `RAMPAGE.spinSpeed` (the "big hit" spin).
  
  Glancing (`GLANCE`) is off for rivals in Rampage, or they'd slide off walls before they wreck. Tune both speeds so a boost ram always works and a side nudge on a straight usually doesn't.
- **Wreck:** the rival is `wrecked` for `RAMPAGE.respawn` (2 s): ghostly, not driven, coasting to a stop. Then it respawns at a deterministic spot: on the racing line `RAMPAGE.respawnAhead` (120 m) ahead of the player, offset sideways by its index, at 70% of its top speed.
- **Rivals:** 8 karts, same AI as Quick race at Medium pace, spread evenly round the track at GO (not on the grid). They keep racing; they don't hunt you in v1. Names: the usual three plus five new ones.
- **Chain:** takedown within `RAMPAGE.chainWindow` (5 s) of the last = chain +1 (max 3). Score += chain level. Each takedown also gives one stored boost.
- **Events:** `takedown { racer, by, chain, kind: 'wall' | 'spin' }`, `respawn { racer }`, `rampageEnd`.
- `sim/ruleset.ts`: `rampageRuleset(trackId)` = track ruleset + hash of `RAMPAGE` + a scripted probe ramming a rival. Generated into `trackRules.ts`.

## Game and look

- `GameMode 'rampage'` in `game.ts`, glue in a new `rampage/rampageGlue.ts` (Host interface, like the Paddock). game.ts only routes events.
- **Slow-mo:** render side only. For 0.6 s after a takedown the loop runs sim steps at 0.3x wall rate (the sim is untouched, run time still counts steps). Off with reduced motion (shake and callout only).
- **Wreck look:** the kart tumbles (render only: roll and hop from the wreck timer, like the Paddock's jumps), smoke and sparks from `raceEffects`, a short crunch from `audio/sound.ts`. Respawn blinks like "Back on track".
- **HUD:** time left (counting down, top bar), takedowns big where the place sits, chain x2 / x3 under it (pink/purple like boost combos). Track map and satnav stay, wrecked karts drawn grey. No place, no laps, no gaps.
- **Callouts:** TAKEDOWN!, WALL TAKEDOWN!, DOUBLE / TRIPLE TAKEDOWN! (new callouts; boost callouts are locked and untouched).
- **Results:** "Rampage · Scrapyard", takedowns, best chain, the board neighbours, Share ("I wrecked 23 karts in 90 s at the Scrapyard. Think you can beat it? 🏁"), Race again, Track.
- **Title:** fifth card **Rampage**, one line: "Wreck as many karts as you can in 90 s." Opens straight to the board step (Scrapyard map, top 10, your best), Play. No track step. Must fit a phone on its side without scrolling (e2e `landscapeMenus`).
- First-run tip: "Ram karts into the walls" over the kart for the first 5 s.

## Board

- Separate from the 3-lap boards (those rank time; this ranks count). Board id `rampage:scrapyard`, ruleset `rampageRuleset('scrapyard')`.
- Submission: `mode: 'rampage'`, `score` (takedowns), `replay`. Server re-runs it (`verifyReplay(..., { rampage: true })`) and stores only if the score matches exactly.
- DB: migration `0008` adds a nullable `score int` to scores (+ index on board, ruleset, score desc). Rank: highest score, tie → earliest.
- Auto-post like other modes (`BoardFlow.offerBoard`, beats this device's last post). Local fallback and PB in localStorage `pb:rampage:scrapyard:<ruleset>`.

## Tests

- `tests/rampage.test.ts`: a boost ram into a rival beside a wall is a takedown; a side nudge on a straight isn't; credit expires after the window; wrecked karts are ghostly and respawn ahead after 2 s; chains cap at x3; each takedown adds a boost (max 3); run ends at exactly 90 s of steps.
- A scripted aggressive driver (`driveLike` style: aims at the nearest rival ahead) scores > 0 on Scrapyard in 90 s, and a do-nothing autopilot scores 0.
- `tests/determinism.test.ts` covers the new module; replay verify round-trip for a rampage run.
- `scoresApi` tests: rampage submissions verified, ranked by score, separate from time boards.
- e2e: title card → track → board → play, a `?bot` rampage run reaches results with a score, axe on the new screens, landscape fit.

## Build order (one PR each)

0. **Mockups** for the owner: title with five cards, a plan view of the Scrapyard layout, the rampage HUD mid-chain on a phone (upright + on its side), results. Get an OK before building (title is a locked look).
1. Track: Scrapyard layout, pinch walls, track tests, `track-lab` plan. Then sim: `sim/rampage.ts`, takedown detection, wrecks, respawn, chain, ruleset, tests. A `scripts/rampage-lab.ts` that prints takedowns per track for the aggressive bot, to tune speeds. **Built** (see "Step 1 as built").
2. Game: Scrapyard theme (scenery, palette, music), mode, glue, slow-mo, wreck look, HUD, callouts, results (local best only). **Built** (see "Step 2 as built").
3. Menus: title card, board step, tip. **Built** (see "Step 3 as built").
4. Board: migration, API, verify, BoardFlow, share. **Built** (see "Step 4 as built").
5. AGENTS.md + README + DESIGN.md (new card, HUD, callouts).

## Step 1 as built (17 Dec 2026)

- **Scrapyard** (`track/scrapyard.ts`): the mocked shape at 1090 m, sweepers r 65-80, one r 18 hairpin, longest straight 118 m, verge 3. Pinches C (start straight), A, B as `extraWalls` (12 m between faces, 40 m long, 12 m funnels). `TrackDef.lanes` (new, optional) tells the autopilot to aim within ±3.5 m through a pinch and lift to 24 m/s there, so CPU karts never touch the tyre walls and bunch up at them; normal tracks have none, so their rulesets didn't move.
- **Rules** (`sim/rampage.ts`, in `RaceSim` behind `opts.rampage`): as planned, plus what tuning needed. A hit from you of 2+ m/s closing **knocks** the CPU kart loose for 0.6 s: no grip, it slides away at least 6 m/s (`knockPush`), so a shove at a pinch or mid-sweeper reaches the wall; on an open straight it doesn't. You hit like a heavier kart (`shove` 1.6 of 2 of the impulse goes to them). Spin takedown at 12 m/s closing (a boost ram; plain rear-ends at top speed don't). Rampage CPU karts are slower (0.815-0.84 of top speed) and take **no boost boxes** (they're your ammo). Rivals: Pip, Rosa, Bolt, Moss, Juno, Tank, Fizz, Ziggy.
- `sim/rampageHunter.ts`: the scripted hunter (drives `?bot` in step 2). `rampage-lab`: hunter ~31 points per run on the Scrapyard vs ~14 on Meadow Loop; an autopilot that never fires a boost scores 0.
- Ruleset: `rampageRulesetId` in `sim/ruleset.ts`, generated as `RAMPAGE_RULES` in `shared/trackRules.ts`. Replays: `runReplay(..., { rampage: true })` returns `score`.

## Step 2 as built (18 Dec 2026)

- **Theme:** `render/scrapyardScenery.ts` (crushed-car stacks 2-5 high, tyre piles, oil drums, scrap heaps near and on the horizon, a crane by the start with a magnet swinging over the road, another with a car hanging out back). Barriers on this theme are tyre stacks (`tyreWalls` in `track/buildTrack.ts`: three tyres a metre apart, every ninth painted orange, white or yellow). Music was already in.
- **Mode:** `GameMode 'rampage'`, `Game.startRampage()`; `?rampage` opens one until step 3's card. `rampage/rampageGlue.ts` + pure `rampage/rampageView.ts` (slow-mo scale, tumble, callout words, clock, chain window), tests in `tests/rampageView.test.ts`.
- **HUD:** the big number is **points** (labelled POINTS), not karts wrecked: with chains one takedown can score 3, so "takedowns" would jump by 3. Results show both (points big, "N karts wrecked · M into walls", best chain). Owner can rename it.
- **Callouts:** `#td-callout`, purple, sits lower than the race callouts so a DOUBLE BOOST! at the same moment doesn't cover it.
- **Results:** Race again, Menu, Garage. No Share or board yet (step 4).
- e2e: `ONLY=rampage` (in core too): a `?bot&rampage` phone run, a takedown with its callout and grey map dot, results "Time!" with the score, axe, back to the title.

## Step 3 as built (18 Dec 2026)

- **Title:** layout A. Daily full width, then Quick race / Time Trial / Rampage / Play a friend in a 2x2 grid (`.mode-cards` is a grid), shorter lines, Rampage rust orange (`.rampage-card`, #ef7d3c). Narrow upright phones (≤ 380 px wide) get a wider, tighter grid so an SE fits. Locked-look snapshot updated with the owner's OK.
- **Board step:** setup's `rampage` step, the only step (`SetupFlow.openRampage`, Back closes): note "Wreck as many karts as you can in 90 s.", Scrapyard map, "Scrapyard · 1090 m · 3 pinch points · 8 CPU karts to wreck" (`rampageFacts`), "Your best: N points" (`pointsText`, `rampageBestKey()`), Garage chip, Play. Step 4 adds the top 10 under the best.
- **Tip:** "Ram karts into the walls" in `#drift-tip` (no button pulse) for 5 s after GO, first run only (`Settings.rampageTip`, `RAMPAGE_TIP`).
- **`?rampage`** is a deep link to the board step; `?bot&rampage` still starts a run straight away (e2e, promo).
- e2e `ONLY=rampage`: `?rampage` opens the board, title card → board (facts, map, no best, axe) → Play → tip shows then hides → the run → back on the board the best is the score. `landscapeMenus` checks the board step fits.

## Step 4 as built (18 Dec 2026)

Asked for alongside the board, so built in the same PR:

- **Scrapyard redone:** ~2440 m, 30 m of road, every turn radius 105 m or more, tyre walls right at the road edge (verge 0.6, no rough ground), **no pinch points**. A lap flat out on a boost never touches a wall (tested), so the driving is about hitting karts.
- **32 karts:** you and 31 CPU karts (31 names), in 8 packs of 4 spread round the lap, yours on the start line.
- **Hit feel:** CPU karts are light. You take none of the shove and are never pushed back; your hits reach 2.8 m; a knocked kart flies off at 14 m/s and you plough through it while it's loose; ramming one at top speed (5 m/s closing) is a takedown; credit lasts 1.5 s. A takedown flings the wreck at 1.15x your speed plus 9 m/s out from the hit, it sails over the walls, flies 9 m high with two rolls (render), and you get a 0.7 s boost.
- **No slow-mo** (removed on request).
- **Board:** as planned. `rampage:scrapyard`, `mode: 'rampage'` + `score`, `validateRampage`, `verifyRampage` (~2 s per post with 32 karts), migration 0008 (`score`), `Db.topPoints`. Client through `BoardFlow` (`FinishedRun.score`), top 10 on the Rampage step, neighbours and a yellow Share on the results. e2e posts a `?bot` run and Node re-simulates it.
- Hunter scores ~130-160 points a run now (it was ~31): the owner may want the scoring retuned once played.

## Bigger crowd (21 Dec 2026)

On request ("quadruple, in pairs, I never want to be around no cars"): 128 karts (127 CPU) in 64 side-by-side pairs, one about every 38 m. Pairs hold together, respawns fill the emptiest spot 130-260 m ahead. `rampage-lab`: about 10 karts within 100 m of you all run, nobody within 60 m for 0% of it; the hunter scores ~215 with the grinding rules below (~130 before the crowd). CPU karts are instanced (`render/crowdKarts.ts`). The ruleset changed, so the board started over.

## Grinding (21 Dec 2026, on request)

Replaces step 4's "top speed is a takedown" and the 14 m/s knock. An instant (spin) takedown now needs a boost: 12 m/s closing. Slower hits lock the CPU kart to your bumper: it takes on your speed (`grindGrip` 0.5 a step), barely bounces and has no grip until 0.35 s after you let go. Push it to a barrier and any touch wrecks it (WALL TAKEDOWN!). Steering firmly into one takes ~0.7 s from near the wall, 1.2-1.7 s from mid-road; a light brush does nothing. The hunter's score drops from ~180 to ~130, a cruising autopilot's from 33 to 8. The board restarted (new ruleset).

## Shove and slide (21 Dec 2026, on request)

"Unless you're at max speed don't take down the cars without hitting them into walls; let me hit them into sliding into walls." Decided by multiple choice:

- **Instant wreck:** full boost only (boost burning and at 90% of boosted top speed, 12 m/s closing). A slow kart hit at normal top speed, or a boost still building or fading, only shoves it.
- **Side hits** closing 4+ m/s sideways send the kart sliding away at 1.4x that (at most 15 m/s) for 1.2 s, with pale tyre smoke. A hard one from mid-road reaches the wall. From behind, or a softer lean, it still sticks to your bumper as in Grinding.
- **Kept:** the takedown's free burst and stored boost, and the same points for both kinds.

The board restarted (new ruleset).

## Later ideas

- Pile-ups: a sliding kart that hits another sends that one sliding too (offered with double wall points, not picked).

- Rivals that fight back (you can be wrecked: -1 and lose your chain).
- Rampage on the four race tracks and the daily.
- A figure-8 track with a flat crossroads for T-bones (needs lap tracking through the cross).
- Live rampage vs friends: most takedowns of CPU karts in the same room.

## Mockup decisions (17 Dec 2026, `docs/mockups/rampage.jpg`)

- **Title:** layout A. Daily full width on top, then Quick race / Time Trial / Rampage / Play a friend in a 2x2 grid with shorter lines ("Just you and the clock. Beat the board.", "Race friends live with a link.", card title "Play a friend"). The Rampage card is **rust orange** (the others stay white, Daily stays yellow).
- **Scrapyard:** the mocked shape (`scripts/mockups/rampage/scrapyard-plan.ts`), stretched to **~1100 m with longer, wider sweepers** (not more pinch points).
- **HUD:** takedowns big where the place sits, x3 chain pill under it, time left top left. On its side: top right under pause.
- **Callouts:** purple.
- **Results title:** "Time!".

## Shorter, urgent, one more go (22 Dec 2026, built)

Agreed with the owner, replacing the fixed 90 s:

- **Clock:** 30 s at GO. Takedowns 1-5 add 2 s each, 6-15 1 s, 16-25 0.5 s, the rest 0.2 s. A flat +1 s would never end for an expert (0.9 takedowns a second).
- **Double points** from 10 s left to the end, even if the clock climbs back over 10 s. Red pulsing edge, ticks, faster music.
- **Overtime:** at 0 a live chain plays on. No more time; the window for the next takedown shrinks 0.3 s each time (3, 2.7, 2.4...).
- **Chain window** 3 s (was 5). **CPU karts** speed up 0.2% a second, at most 12%.
- **Next score to beat** in the HUD: your best, then the next name up the board.
- **Medals** at 10 / 40 / 100 points. **Race again** first on the results, 2 s countdown, results after 1.1 s.
- New ruleset, so the board and bests start fresh; the 90 s scores stay in the database, not shown.

`rampage-lab` (4 runs each): casual 3-26 points in 34-47 s, good 44-86 in 46-60 s, expert (the hunter) 144-202 in 59-66 s with up to 8 s of overtime.
