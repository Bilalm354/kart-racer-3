# Kart Racer 3

**▶ Play: [kart-racer-3.vercel.app](https://kart-racer-3.vercel.app)** (phone or desktop, nothing to install)

A playful low-poly arcade kart racer that runs in the browser. Drift to charge boosts, grab boost boxes and fire them when you like, nail the rocket start and beat three AI rivals, or chase your own ghost in Time Trial for the global leaderboard.

<p align="center">
  <img src="docs/gameplay.webp" alt="A kart drifting through a hairpin with sparks, then boosting down the straight past a rival" width="720">
</p>

<p align="center">
  <img src="docs/phones.jpg" alt="Title screen and a race in portrait on a phone" height="360">
  <img src="docs/podium.jpg" alt="Results screen with a podium and standings" height="360">
</p>

TypeScript · three.js · Vite · Vercel Functions · Neon Postgres · Vitest · Playwright. No model, texture or audio files: karts, tracks, scenery and sound are all generated in code, so the whole game is **~170 KB gzipped** and starts in under two seconds on a throttled phone.

## Play

- **Phone (portrait or landscape):** the kart accelerates for you. Drag on the left half to steer (a faded stick shows where), hold **DRIFT** through corners, **BRAKE** to slow down, **BOOST** to fire a stored boost, **LOOK BACK** to see who's behind. Tap the screen right on **GO!** for a rocket start. Settings offer a floating or fixed stick or arrow buttons, in three sizes. A full-screen button appears where the browser supports it.
- **Desktop:** arrow keys: <kbd>↑</kbd> go, <kbd>←</kbd>/<kbd>→</kbd> steer, <kbd>↓</kbd> brake. Hold <kbd>Space</kbd> while turning to drift and release to boost, <kbd>Shift</kbd> fires a stored boost, <kbd>A</kbd> looks back, <kbd>Esc</kbd> pause, <kbd>R</kbd> restart. A key guide stays in the corner while you race. Press <kbd>↑</kbd> on **GO!** for a rocket start (too early and you stall).
- **Sound:** mute from the HUD, pause menu or title screen; separate Music, Engine and Effects volumes.

**Easy to pick up:** on Easy the rivals ease off when you fall behind, and the kart never needs a throttle on a phone. **Hard to master:** a drift charges through three spark colours (blue, orange, purple), each a longer boost. Steering into the drift charges faster but tightens the line. On Hard you need clean drifts *and* a rocket start to win. **Boost boxes** sit in loose groups across the road: one each, up to three stored, so the pack all get a chance but you have to steer to catch one. Two tracks: **Meadow Loop** (two hairpins and a long straight) and **Dune Canyon** (sunset switchbacks).

## How it works

```
 keyboard / touch           AI rivals (autopilot)          input replay
        \                         |                         /
         v                        v                        v
  sim/raceSim.ts   every kart stepped together at a fixed 60 Hz, deterministic
    ├─ sim/kartPhysics.ts  arcade handling: eased throttle, grip, radius-based drift, boosts
    ├─ core/physics.ts     collision: kart circle vs barrier capsules, slide along walls; kart-to-kart pushes
    ├─ sim/race.ts         countdown, ordered checkpoints, laps, timing, placings
    └─ sim/startBoost.ts   rocket start judged against GO
         |
         v  (interpolated between sim steps)
  game.ts → render/* (three.js)   ui/* (DOM HUD)   audio/* (Web Audio synth)
         |
         v
  services/leaderboard.ts → /api/scores (Vercel Function) → Neon Postgres
                          ↘ localStorage fallback
```

**A custom collision module instead of a physics engine.** The first version used Rapier, which added ~1.2 MB gzipped of WebAssembly, more than the rest of the game seven times over, for a game that has to open fast on a phone. Karts on a flat track only need "circle vs. wall segment, slide along it" and "circle vs. circle", which is about 130 lines (`core/physics.ts`). `CollisionWorld` is the seam if an engine is ever needed (ramps, loops).

**A fixed-timestep, deterministic simulation.** Handling, collision and race logic are pure TypeScript with no three.js or DOM (`src/sim`, `src/track`, `core/physics.ts`). They step at exactly 60 Hz, and rendering interpolates between steps, so lap times don't depend on the screen's refresh rate. Because it's deterministic:
- the tests run whole 4-kart races in Node in a fraction of a second;
- a Time Trial is saved as its inputs (run-length encoded, about 15 KB for three laps). Re-running them reproduces the lap times to the millisecond (`tests/replay.test.ts`). Each leaderboard submission carries its replay;
- each track has a **ruleset fingerprint**: a hash of its layout, the handling numbers and a short scripted drive through the real simulation. Times, ghosts and leaderboard rows are filed under it, so when a change would make old times unfair, they quietly stop competing with new ones (`sim/ruleset.ts`).

**Data-driven tracks.** A track is a list of turtle-style pieces (`straight 260`, `left 180° r17`, …) plus width, colours, pads and theme (`track/tracks.ts`). From that one definition the code builds:
- the spline;
- the road mesh, curbs and barriers (pulled in on tight bends so they never cut the road);
- the colliders and checkpoints;
- an elastic-band **racing line** for the AI;
- the mini map on the track picker;
- the server's minimum plausible lap time.

**AI rivals on the same physics as you.** Each rival runs a pure-pursuit autopilot along the racing line. It plans braking from the curvature ahead and decides when to drift and when to release. Rivals have their own line (one cuts corners, one runs wide), wander and pace. Difficulty is a small table of speed, pace, drift skill and rocket-start odds (`sim/rivals.ts`), and light rubber-banding applies only on Easy.

**Tests that encode game feel.** 83 unit tests, many of which are design rules rather than code checks:

| Rule | Where |
|------|-------|
| Every corner is wider than the road, every track has two hairpins and a long straight, and no barrier sits on the road | `tests/track.test.ts` |
| A driver who drifts well beats one who never drifts | `tests/track.test.ts` |
| Grip steering at top speed is too wide for a hairpin, so you must drift or brake | `tests/kartPhysics.test.ts` |
| Acceleration eases in, boosts ramp in and taper out, and the drift circle feels the same at any speed | `tests/kartPhysics.test.ts` |
| Easy is beatable by a sloppy driver; Hard beats anyone who doesn't drift; an expert with a rocket start is within 2% of the Hard winner | `tests/raceSim.test.ts` |
| Mashing the start doesn't help | `tests/startBoost.test.ts` |
| The server rejects impossible laps, bad names and floods | `tests/scores.test.ts` |

`scripts/sim-lab.ts`, `race-lab.ts` and `track-lab.ts` print lap times, drift counts and track plans while tuning.

**End-to-end on emulated phones.** `e2e/smoke.mjs` drives the production build in Chromium (Playwright) as:
- a desktop with a keyboard;
- an iPhone in portrait and in landscape;
- a Pixel 7 in portrait.

It checks real touch steering with no autopilot, a keyboard rocket start, drift, pause, kart counts and both tracks. With `FULL=1` it also races three laps to the podium and submits a Time Trial with its replay. It fails on any console error. This caught bugs no unit test could, such as a phone kart that wouldn't accelerate.

**A small, careful backend.**
- `api/scores.ts` is the only code that talks to the database.
- The request logic (`src/shared/scoresApi.ts`) is plain web `Request`/`Response` against a `Db` interface, so it's unit tested with a fake.
- It validates the track, the name and the lap count, and checks each lap against a per-track physical minimum generated from the track data.
- It rate-limits by a salted SHA-256 of the IP; the raw IP is never stored.
- Without a database, the game quietly keeps scores on the device.

**Performance.** The build has:
- instanced trees and barriers, merged canyon props and pooled particles;
- shaders precompiled before the first frame;
- automatic quality scaling (resolution, then shadows) when the frame rate drops.

Lighthouse (mobile): Accessibility 100, Best Practices 100, SEO 100, First Contentful Paint 1.7 s, CLS 0. The Performance score is limited by "blocking time" from the live 3D title screen, which the headless test machine renders on the CPU; measure on a real device.

**Built with AI assistance.** I developed this with [Claude Code](https://claude.com/claude-code) as a pair programmer, working in phases: brief, implement, test, look at the screenshots, ship. I set the design goals and acceptance criteria ("two hairpins", "Easy must be beatable by a novice", "replays must be bit-exact"). Claude wrote most of the code and the tests that hold it to those goals, and every change went through lint, typecheck, unit tests, the phone E2E run and a look at the screenshots before deploying. `CLAUDE.md` is the project brief that keeps new sessions consistent.

## Project layout

```
src/
  sim/       kartPhysics, raceSim, race, autopilot, rivals, startBoost, replay, ghost   (pure)
  track/     tracks (data), trackPath, walls, racingLine, pads, buildTrack             (pure, except buildTrack)
  core/      physics (collision), input
  render/    three.js: karts, scenery (meadow / canyon), camera, effects
  ui/        DOM HUD and screens
  shared/    rules shared by the game and the API (no browser or Node APIs)
  services/  leaderboard (API + localStorage fallback), settings storage
api/         Vercel Function: /api/scores
db/          SQL migrations
tests/       Vitest unit tests        e2e/  Playwright smoke test        scripts/  tuning labs
```

## Develop

```bash
npm install
npm run dev        # http://localhost:5173 (no /api here: scores stay on the device)
npm test           # unit tests (Vitest)
npm run lint
npm run typecheck  # app + API
npm run build      # production build in dist/
```

Browser smoke test (needs Playwright with Chromium):

```bash
npm run build && npx vite preview --port 4173 &
npm run e2e              # FULL=1 npm run e2e also races to the podium and submits a time trial
```

URL flags: `?test` exposes `window.__game`, and `?bot` lets the autopilot race for you. `node scripts/og-image.mjs` re-renders the social preview image from the running game.

## Global leaderboard (optional)

Without a database, times are saved on the player's device. To share one leaderboard:

1. In Vercel, open the project → **Storage** → **Create Database** → **Neon** → pick a region near `iad1` → **Connect** to `kart-racer-3` for all environments. This adds `DATABASE_URL` to the project.
2. Optional: add `SCORES_IP_SALT` (any random string) under Settings → Environment Variables.
3. Redeploy. The API creates its `scores` table itself on first use (`src/shared/schema.ts`, same as `db/migrations/0001_scores.sql`), so there's nothing to run by hand. `GET /api/scores?track=meadow-loop` should return `{"entries":[]}` instead of `{"configured":false,...}`.

Only Time Trial times are submitted. The track limits the server checks are generated from the track data (`npx tsx scripts/gen-track-rules.ts`, kept in sync by a test).

## Roadmap

- **Verify replays on the server.** The sim is pure and deterministic, so the API can re-run each submitted replay and accept only the time it reproduces. That makes the leaderboard cheat-proof rather than just plausible.
- **Online multiplayer.** The same sim on a server (authoritative, 60 Hz), with clients sending inputs and interpolating, as the ghost and replay already do.
- **More tracks** from the piece-based format, maybe a simple in-browser track editor that shares a track as a URL.
- **Items and hazards**, gamepad support, an installable PWA for offline play.

## Deploy

Vercel builds every push to `main` (`vercel.json`: Vite, `dist/`, immutable caching for hashed assets; `api/` becomes serverless functions). GitHub Actions runs lint, typecheck, tests and the build on every push and PR.
