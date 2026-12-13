# CLAUDE.md

Browser kart racer (desktop + phones). TypeScript, three.js, Vite. All karts, track, scenery and sound are generated in code: no model, texture or audio files. Read this first; read README.md only if you need the player-facing details.

**Keep this file current.** When a change makes anything here wrong or incomplete (new module, new command, changed architecture rule, new deploy step, a lesson worth not relearning), update this file in the same commit. Keep it short: facts a new session needs, not a changelog.

## Commands

```bash
npm run dev         # http://localhost:5173
npm test            # Vitest unit tests (Node, no browser)
npm run lint
npm run typecheck
npm run build       # tsc + vite build -> dist/
# Browser smoke test (Playwright + Chromium are preinstalled in cloud sessions):
npm run build && npx vite preview --port 4173 &   # then:
npm run e2e         # FULL=1 also races 3 laps with the autopilot
```

Before committing run lint, typecheck, test and build (that is what CI runs). Run `npm run e2e` when touching input, UI flow, rendering or anything phone-specific: it is not in CI. It writes screenshots to `e2e/screenshots/` (gitignored); only look at them when you need to, images are expensive.

URL flags: `?test` exposes `window.__game`; `?bot` lets the autopilot drive.

## Architecture rules

```
input (core/input.ts) / autopilot (sim/autopilot.ts)
   -> sim/kartPhysics.ts   arcade handling: desired velocity, drift, boost
   -> core/physics.ts      collision: kart circle vs wall capsules, slides along walls
   -> sim/race.ts          countdown, ordered checkpoints, laps, timing
   -> game.ts              glue -> render/* (three.js), ui/ui.ts (DOM HUD), audio/sound.ts (Web Audio synth)
```

- **The simulation is pure TS.** `src/sim`, `src/core/physics.ts` and `TrackPath` must not touch three.js scene objects, the DOM or `window`. (`trackPath.ts` uses three's `CatmullRomCurve3` maths only.) This is what lets tests run races in Node and could later run on a server.
- **Fixed 60 Hz timestep** (`STEP` in `game.ts`); rendering interpolates. Race time counts sim steps, never wall-clock time. Don't put `dt`-from-the-frame into simulation code.
- **No physics engine, on purpose.** Rapier was tried and dropped (~1.2 MB gzipped WASM; the game must load fast on phones). Collision goes through the `CollisionWorld` interface in `core/physics.ts`, the seam for an engine if ramps or kart-to-kart contact ever need one. The header comment in `kartPhysics.ts` still mentions Rapier; that is stale.
- **Tracks are data** (`src/track/tracks.ts`): control points of a closed centripetal Catmull-Rom spline, scale, width, verge, boost pads, palette. `TrackPath` samples it every ~1.5 m (position, tangent, distance `s`, curvature). `buildTrack.ts` builds "ribbons" (triangle strips offset from the centreline) for road, edge lines and corner curbs, plus wall segments that feed both the instanced render mesh and the collision world. The track is rebuilt on every load; nothing about it is stored.
- **Axes:** Y up, yaw 0 faces +Z, forward = (sin yaw, 0, cos yaw), positive steer = right = yaw decreasing. Sign mistakes here are the most common bug.
- **Leaderboard** only through the `LeaderboardService` interface (`services/leaderboard.ts`): Supabase when `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` are set, else localStorage. Other persistence (settings, personal best, ghost lap at 20 Hz) is localStorage via `services/storage.ts`.
- **Performance matters on phones:** use `InstancedMesh` for repeated objects, pooled particles (`render/effects.ts`), and keep the bundle small (currently ~155 KB gzipped). Ask before adding a runtime dependency.
- No UI framework: the HUD and menus are plain DOM in `index.html` + `ui/ui.ts` + `style.css`.

## Tests that guard the game feel

`tests/track.test.ts` runs full races with the autopilot for every track in `TRACKS`:
- min corner radius must exceed `width/2 + verge`, or the inner barrier folds over itself. If you widen a road, raise the track's `scale`.
- the autopilot must finish inside the barriers, with average lap 20–70 s.
- drifting well must beat never drifting (by >2%). If you retune `TUNING` in `kartPhysics.ts`, this must still pass; don't loosen it to get green.

Add a test alongside any new mechanic, and an e2e check for anything that only breaks in a real browser (the phone auto-accelerate bug was one).

## Deploy

- Vercel project `kart-racer-3` builds from git (`vercel.json`: Vite, `dist/`, immutable cache for `/assets/*`). Production: kart-racer-3.vercel.app. Preview URLs are behind Vercel login.
- No Supabase env vars are set on Vercel yet, so production uses the localStorage leaderboard. To enable: run `supabase/migrations/0001_race_times.sql`, then set the two `VITE_` vars in Vercel. The anon key is public by design; RLS allows only select and insert.
- CI: `.github/workflows/ci.yml` (lint, typecheck, test, build) on push to main and on PRs.

## Map of `src/game.ts` (largest file, ~660 lines)

Constructor builds renderer, lights, track, scenery, karts, physics. Then: `bindUi`/`showTitle`/`startRace`/`setPaused` (screen flow), `frame` (accumulator loop) -> `tick` (one sim step: input, kart, collision, race, ghost recording), `onKartEvent`/`onRaceEvent` (sound, effects, HUD), `render` (interpolation, camera, ghost, effects), `watchPerformance` (auto quality). If a feature makes it much bigger, extract the screen flow or the quality scaling into their own modules first, with no behaviour change.
