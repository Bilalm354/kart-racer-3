# Plan: split `src/game.ts`

**Status: done.** game.ts is ~1,100 lines; the five modules below exist (see the AGENTS.md map). Bundle ~201 KB gzipped.

**Why:** `game.ts` is ~2,250 lines and almost every session reads it, which costs tokens and time. Goal: `game.ts` under ~1,000 lines, holding just the loop, sim and race glue, with each other part in a module a session can read alone.

**Rule:** no behaviour change. Move code only: no renames of DOM ids, no tuning, no sim changes. The ruleset fingerprint (`npx tsx scripts/gen-track-rules.ts`) must come out unchanged, and so must every e2e result.

## Pattern to follow

The existing flows (`ui/setupFlow.ts`, `ui/challengeFlow.ts`, `ui/liveFlow.ts`, `ui/garage.ts`) each take a small `Host` interface that `Game` implements. Do the same: each new module gets a `XxxHost` interface listing exactly what it needs from `Game` (getters and callbacks), not the whole `Game`.

Line numbers below are from an earlier ~2,050-line version: find code by method name. Methods added since (practice, spectating: `startPractice`, `feedPractice`, `sendPracticePose`, `startWatching`, `watchNext`, `stopWatching`) go with the live race glue in step 4.

## Extractions, in order (one commit each, all checks green after each)

| # | New module | Moves out of game.ts | ~lines |
|---|---|---|---|
| 1 | `render/raceEffects.ts` | `emitEffects`, `boxBurst`, `confetti`, `STALL_SMOKE`, `CONFETTI` (pure rendering from racer state + `Effects`) | 110 |
| 2 | `ui/fullscreen.ts` | `fullscreenSupported`, `isFullscreen`, `toggleFullscreen`, `FsDoc`/`FsEl` | 25 |
| 3 | `ui/boardFlow.ts` | the leaderboard and posting side: `showBoard`, `showSeriesBoard`, `boardRun`, `rename`, `syncPlateName`, `boardName`, `offerBoard`, `posted`, `showResultsBoard`, `showSeriesResults`, `submitSeries`, `renderBoard`, `savedEntries`, `setRung`, `challengeFromTrial`, `submitScore`, `postLap`, `postedStatus` (lines ~960-1330) | 370 |
| 4 | `liveRace.ts` (beside game.ts) | live race glue: `LiveRival`, `LiveRace`, `feedRival`, `liveClock`, `sendPose`, `updateFinishGap`, `recordHeadToHead`, `livePlace`, `rivalTimeMs`, `liveRoomChanged`, `showLiveResults`, `updateRivalTag` | 200 |
| 5 | `ui/menuBindings.ts` | `bindUi` (375-740): DOM listeners for title, pause, settings, results. Split by screen inside the module if it helps; the `on(sel, fn)` helper goes with it | 370 |

Do the low-risk ones first (1, 2), then 3 and 4, and `bindUi` last: it touches the most state.

## Done when

- `game.ts` ≤ ~1,000 lines; no new module over ~450.
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` pass after every commit.
- `npm run e2e` passes locally (it is not in CI); run `FULL=1 npm run e2e` once at the end (replay verify, live 3 laps).
- `scripts/gen-track-rules.ts` produces no diff.
- Bundle size about the same (~197 KB gzipped).
- AGENTS.md "Map of `src/game.ts`" section rewritten to list the new modules; the "If it grows much more, extract..." line updated.
- Squash-merged to main via PR, production deploy READY.

## Risks

- `this` bindings: moved methods used as callbacks (`ui.onX = this.foo`) must stay bound (arrow functions or `.bind`).
- Shared mutable state (`screen`, `paused`, `gameMode`, `gp`, `series`, `live`): keep it on `Game`, expose through the Host; don't duplicate it in a module.
- Import cycles: modules must not import `game.ts` (types only via the Host interface).
- Pure-sim rule: nothing moved into `src/sim` or `src/shared`; these are UI/render modules.
