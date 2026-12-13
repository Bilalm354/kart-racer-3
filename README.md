# Kart Racer

A playful low-poly kart racer that runs in the browser, on desktop and phones. Race three AI rivals on Easy, Medium or Hard, or set a Time Trial against the ghost of your best lap. Drift through corners to charge a boost, nail the rocket start, and hit the boost pads.

Built with **TypeScript**, **three.js** and **Vite**. No 3D model or audio files: the karts, track, scenery and sound are all generated in code, so the whole game is about 155 KB gzipped.

## Play

- **Desktop:** <kbd>W</kbd> go, <kbd>A</kbd>/<kbd>D</kbd> steer, <kbd>S</kbd> brake or reverse, hold <kbd>Space</kbd> while turning to drift (release to boost), <kbd>Esc</kbd> pause, <kbd>R</kbd> restart. Arrow keys work too. Press <kbd>W</kbd> right on **GO!** for a rocket start.
- **Phone (portrait or landscape):** the kart drives itself. Drag on the left half to steer; hold **DRIFT** through corners; **BRAKE** to slow down; tap the screen on **GO!** for a rocket start. A full-screen button appears where the browser supports it.

### The skill part

Drifting is easy to start and hard to master. Hold a drift and the sparks change colour: blue → orange → purple. Each level gives a longer boost when you let go. Steering *into* the drift charges it faster but makes the line tighter. A simulated driver that drifts well is about 5% faster per lap than one that never drifts, and a test checks that stays true when the handling is tuned.

## How it works

```
 input (keyboard / touch)        autopilot (title screen, tests)
            \                      /
             v                    v
      sim/kartPhysics.ts   arcade handling: grip, drift, boost
             |  desired movement
             v
      core/physics.ts      collision: circle vs barrier capsules, slide along walls
             |
             v
      sim/race.ts          countdown, ordered checkpoints, laps, timing
             |
             v
      game.ts  -->  render/* (three.js)   ui/* (DOM HUD)   audio/* (Web Audio)
```

- **Fixed 60 Hz simulation** with interpolated rendering, so handling and lap times don't depend on the screen's refresh rate.
- **The simulation is pure TypeScript** (`src/sim`, `src/track`, `src/core/physics.ts`) with no rendering code. It's unit tested in Node, and it's the piece that would move to a server for multiplayer.
- **Tracks are data** (`src/track/tracks.ts`): control points of a closed spline, plus width, boost pads and colours. The road, curbs, barriers and colliders are all built from that.
- **Collision** is a small custom module instead of a physics engine. Rapier added ~1.2 MB gzipped of WebAssembly, too much for a game meant to open quickly on a phone. `CollisionWorld` is the seam if an engine is needed later (ramps, kart-to-kart contact).
- **Leaderboard** goes through a `LeaderboardService` interface: a Vercel serverless function (`api/scores.ts`) in front of Neon Postgres, falling back to the browser's localStorage when there's no database or no network. The function is the only thing that touches the database. It validates names and per-track plausible lap times, and rate-limits by a salted IP hash. Each Time Trial score carries its input replay (~15 KB), and the deterministic sim reproduces the run exactly from it.
- **Ghost laps** are recorded at 20 Hz and replayed with interpolation; a saved lap is a few KB in localStorage.
- **Performance:** instanced meshes for trees and barriers, pooled particles, and automatic quality scaling (resolution, then shadows) if the frame rate drops.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run lint
npm run typecheck
npm run build      # production build in dist/
```

Browser smoke test (needs Playwright with Chromium installed):

```bash
npm run build && npx vite preview --port 4173 &
npm run e2e              # FULL=1 npm run e2e also races 3 laps with the autopilot
```

Add `?test` to the URL to expose `window.__game` for debugging, and `?bot` to let the autopilot race for you.

## Global leaderboard (optional)

Without a database, times are saved on the player's device. To share one leaderboard:

1. In Vercel, open the project → **Storage** → **Create Database** → **Neon** (Serverless Postgres) → pick a region near `iad1` → **Connect** to `kart-racer-3` for all environments. This adds `DATABASE_URL` to the project.
2. Create the table: open the database in Neon (Storage → the database → **Open in Neon**) → **SQL Editor**, paste `db/migrations/0001_scores.sql`, and run it. Or: `psql "$DATABASE_URL" -f db/migrations/0001_scores.sql`.
3. Optional: add `SCORES_IP_SALT` (any random string) under Settings → Environment Variables.
4. Redeploy. `GET /api/scores?track=meadow-loop` should return `{"entries":[]}` instead of `{"configured":false,...}`.

Only Time Trial times are submitted. The track limits the server checks are generated from the track data (`npx tsx scripts/gen-track-rules.ts`, kept in sync by a test).

## Deploy

The repo is ready for Vercel: import it, and Vercel detects Vite (`vercel.json` sets the build and long-term caching for hashed assets). CI on GitHub Actions runs lint, typecheck, tests and a build on every push.
