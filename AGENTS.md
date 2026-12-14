# AGENTS.md

**Kart Racer 3**: a playful low-poly arcade kart racer for desktop and phones, built as a portfolio piece (it should impress a recruiter who opens the link on a phone). TypeScript, three.js, Vite. All karts, tracks, scenery and sound are generated in code: no model, texture or audio files. Read this first; README.md is the player/recruiter-facing overview.

**Keep this file current.** When a change makes anything here wrong or incomplete (new module, command, architecture rule, deploy step, or a lesson worth not relearning), update this file in the same commit. Keep it short: facts a new session needs, not a changelog.

**Plans:** roadmap and tickets live in `docs/*-plan.md` (`docs/feel-pass-plan.md`: title, controls, drift, boost combos, done; `docs/multiplayer-plan.md`: phase 1, async challenges, is merged; phase 2, race the creator, is merged; phase 3, live races, is built: see its section). Read the relevant one before starting planned work.

## Commands

```bash
npm run dev         # http://localhost:5173
npm test            # Vitest unit tests (Node, no browser)
npm run lint
npm run typecheck
npm run build       # tsc + vite build -> dist/
npx tsx scripts/track-lab.ts   # track numbers + SVG plan of each track in scripts/out/ (gitignored)
npx tsx scripts/sim-lab.ts     # autopilot laps per track: lap times, drifts, boosts, worst line
node scripts/svg-to-png.mjs scripts/out/<id>.svg   # view a track plan as PNG
npx tsx scripts/race-lab.ts    # 4-kart races per difficulty: who wins, gaps (calibrating rivals)
npx tsx scripts/gen-track-rules.ts   # after changing a track: regenerate src/shared/trackRules.ts
npx tsx scripts/verify-replay.ts sub.json   # re-simulate a score submission as the server does
npx tsx scripts/dev-api.ts     # /api/challenges + /api/creator in memory on :8787 (npm run dev proxies; e2e starts its own). Creator key dev-creator-key-0000, pings printed
cd party && npm ci && npm run dev   # live race rooms (the real worker, wrangler dev) on :8790, where the game looks on localhost
node scripts/live-smoke.mjs [ws://127.0.0.1:8790]   # two fake players race through a live room server
node scripts/og-image.mjs [track] [ms]   # re-render public/og.png from a running preview
node scripts/pwa-icons.mjs     # app icons + favicon in public/ from scripts/icon/frame.png
node scripts/icon-frame.mjs [track] [moment] [angle]   # re-capture that frame from a real AI race (needs npx vite --port 5199)
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test and build on pushes to main and on PRs. Run all four before committing.

**Browser smoke test** (`e2e/smoke.mjs`, not in CI). Run it when touching input, UI flow, rendering or anything phone-specific:
- In cloud sessions Playwright and Chromium are installed globally, but ESM `import 'playwright'` won't find them. Once per session: `ln -sf "$(npm root -g)/playwright" node_modules/playwright`.
- Build, then start `npx vite preview --port 4173 --strictPort` as a background task (a plain `&` gets killed with the shell; background tasks also time out, so restart it if e2e reports `ERR_CONNECTION_REFUSED`).
- `npm run e2e`, or `FULL=1 npm run e2e` to also race 3 laps with the autopilot (about 2 minutes).
- It checks a phone driving with no autopilot, a keyboard (Shift) and touch (BOOST) rocket start, the TAP! bubble, drift and pause, then desktop and two phone sizes. It runs axe-core on every menu screen (serious or critical issues fail), drives the menus by keyboard, checks reduced motion, asks Chrome if the app is installable and reloads it offline. Last, a challenge end to end: a desktop (also the creator device, `?creator=`) creates one and sets a lap, a phone opens the `?c=` link, races that ghost, a second phone races the creator and taps Challenge Bilal (checks the ping), and the board order is checked (about 2 minutes; API = `scripts/dev-api.ts`); the ping's live link is checked too. Then a live race: a desktop creates a room, a phone joins by `?r=`, both start within 250 ms, the rival is drawn near where it really is, and the phone drops out so the AI takes over (`FULL=1`: both finish 3 laps and check each other's replay). The live parts need `npm ci` in `party/` once (e2e starts `wrangler dev`). `ONLY=live`, `ONLY=challenge` or `ONLY=gp` (Random + Grand Prix flow) runs just that part. With `FULL=1` the Time Trial's submission is answered by `scripts/verify-replay.ts`, so a replay recorded in Chromium must verify in Node. Screenshots go to `e2e/screenshots/` (gitignored); only look at the ones you need, since images are expensive.

URL flags: `?test` exposes `window.__game`; `?bot` lets the autopilot drive the race (`?bot=0`: without boost boxes); `?c=CODE` opens a challenge; `?r=CODE` joins a live race.

Vitest hides `console.log` from passing tests. For numbers while tuning, use `scripts/sim-lab.ts` / `track-lab.ts`, not logging in tests.

## Architecture rules

```
input (core/input.ts) / autopilot (sim/autopilot.ts, follows track/racingLine.ts)
   -> sim/kartPhysics.ts   arcade handling: desired velocity, drift, boost, stall
   -> core/physics.ts      collision: kart circle vs wall capsules (track/walls.ts), slides along walls
   -> sim/race.ts          countdown, ordered checkpoints, laps, timing
   -> sim/startBoost.ts    rocket start: press BOOST on GO (Shift/D, or the BOOST button)
   -> sim/items.ts         boost boxes (seeded layout per track), stored boosts (max 3), fired with the item button; quick taps chain x2/x3
   -> sim/ruleset.ts       fingerprint of track + handling + sim behaviour; Time Trial times are filed under it
   -> game.ts              glue -> render/* (three.js), ui/ui.ts (DOM HUD), audio/sound.ts (Web Audio synth)
```

- **The simulation is pure TS.** `src/sim`, `src/core/physics.ts`, `track/trackPath.ts`, `track/walls.ts`, `track/pads.ts` and `track/racingLine.ts` must not import three.js or touch the DOM or `window`. This lets tests run whole races in Node, and the API re-runs replays with it.
- **The simulation is bit-exact on every JS engine.** Use `core/detMath.ts` (`sin`, `cos`, `atan2`, `asin`, `exp`, `pow`, `hypot`), never `Math.sin` & co., `Math.random` or `**`: those are engine-approximated, and a replay recorded in Safari must re-simulate identically in Node. `+ − × ÷`, `Math.sqrt/floor/round/abs/min/max` are exact and fine. `tests/determinism.test.ts` enforces it. `trackPath.ts` has its own port of three's centripetal Catmull-Rom for the same reason.
- **Fixed 60 Hz timestep** (`STEP` in `game.ts`); rendering interpolates between steps. Race time counts sim steps, never wall-clock time. Never feed frame `dt` into simulation code.
- **No physics engine, on purpose.** Rapier was tried and dropped: about 1.2 MB gzipped of WASM, and the game must load fast on phones. Collision goes through the `CollisionWorld` interface in `core/physics.ts`, the seam for an engine if ramps or kart-to-kart contact ever need one.
- **Tracks are data** (`src/track/tracks.ts`). Two ways to describe one:
  - `layout`: turtle-style pieces (`{ straight: m }`, `{ turn: deg, r: m }`, positive turn = left) that must close the loop. Preferred, because "a 17 m hairpin" is exact.
  - `points`: Catmull-Rom control points, with `scale`.

  Either becomes a closed centripetal Catmull-Rom spline. `TrackPath` samples it every ~1.5 m (position, tangent, distance `s`, signed curvature). `walls.ts` computes barrier segments (pulled in on the inside of tight bends so they never fold or reach the road). `buildTrack.ts` turns path and walls into three.js meshes ("ribbons" for road, lines and curbs; instanced barriers). `racingLine.ts` computes the fast line the autopilot follows. Nothing about tracks is stored; they are rebuilt on load.

  Four tracks: Meadow Loop and Dune Canyon (~1150 m), Jungle Ruins (small, ~990 m, Monaco-inspired corners) and Alpine Pass (large, ~1840 m, famous corners from Suzuka, Silverstone, Istanbul, Monza). Each has a `theme` (scenery in `render/scenery.ts` + `render/<theme>Scenery.ts`, music in `audio/music.ts`) and optional look-only `scenery` extras (Jungle's tunnel arches), which the ruleset ignores. To close a new layout, pick two non-parallel straights and solve their lengths so the end meets the start (`track-lab.ts` prints the gap). Many tight corners in a row make Easy unbeatable for a non-drifter (they reward line and drift), which is why Jungle opens its 90° corners and keeps only its two hairpins tight.
- **Axes:** Y up, yaw 0 faces +Z, forward = (sin yaw, 0, cos yaw), right = (-cos yaw, 0, sin yaw), positive steer = right = yaw decreasing. Positive curvature and positive `turn` = left. Sign mistakes here are the most common bug.
- **Leaderboard** only through the `LeaderboardService` interface (`services/leaderboard.ts`), always with a localStorage fallback so the game never breaks. Settings, personal bests and ghost laps (20 Hz) are localStorage via `services/storage.ts`, keyed by track id.
- **Performance matters on phones:** `InstancedMesh` for repeated objects (barriers, boost boxes in `render/itemBoxes.ts`), pooled particles (`render/effects.ts`), pixel ratio capped and auto-lowered (`watchPerformance`), bundle ~181 KB gzipped. Ask before adding a runtime dependency.
- **Kart model** (`render/kartModel.ts`): primitives only. Helmet is the kart's `body` colour with `accent` stripes. Wheel spin is capped per frame (`MAX_SPIN_STEP`) or fast wheels alias into looking frozen or backwards (wagon-wheel effect); a code-drawn blur disc fades in with speed.
- **Auto-accelerate:** the kart always accelerates on its own, keyboard and touch alike (`Input.read`); ↓ / BRAKE brakes. `Input.touchActive` (on for `pointer: coarse` and after any touch, off after a key) only picks which prompts and buttons show.
- **Touch:** Steering is a setting (`Settings.steerMode`): `floating` stick on the left half (a faded "ghost" stick rests in the lower third, `--stick-y` in `style.css`, until the first touch), `fixed` stick, or `dpad` arrow buttons; size small/medium/large. Right side: DRIFT, BRAKE, BOOST (fires a stored boost; reads X2 / X3 and pulses while another tap would chain, pulses in the countdown for the rocket start; a TAP! / AGAIN! bubble, `.item-tip` via `ui.setItemTip`, shows after ~3 s holding a boost or while a combo tap is open), LOOK BACK (camera only, not sim input). Desktop keys live in `KEYS` (`core/input.ts`): ←/→ steer, ↓ brake, Space drift, Shift (or D) boost, A look back; no WASD. The key guide (`#hint`) stays on screen while racing on desktop, folded to one line after the first lap (`ui.compactHint`). On phones held upright the speedo and boosts sit under the top bar, clear of the thumbs; close karts on the race strip stack off the line. HUD: boost meter under the speedo, stored-boost diamonds, a race strip (every kart's progress) and gap to the kart ahead/behind. Anything new must be playable with touch alone.
- **Sound** (`audio/sound.ts`): three buses with their own volume (music, engine = motor + skid, effects) under a master that the mute toggles. Music is a synthesised loop per track theme (`audio/music.ts`). Mute buttons: HUD, pause menu, title; sliders in pause and Settings.
- **Boost boxes:** groups of 5 scattered across the road on gentle stretches, the same layout every race on a track (seeded by track id). A kart takes every box it touches while it has room (max 3); full karts drive through; boxes respawn after 1.5 s. **Combos:** a tap within `comboWindow` (0.4 s) of the last fires the next stored boost as x2, then x3 (`comboStrength` 1.2 / 1.4 of boost top speed); x2/x3 burn pink/purple (flame, exhaust, vignette, button) with DOUBLE / TRIPLE BOOST! callouts; pickups toast how to fire and, once per race, how to combo (`Game.boostPrompt`). Skilled rivals (`itemSkill` ≥ 0.7) chain too. Rivals line up with boxes and time their boosts by `itemSkill`; `RaceSim.driveLike` lets tests and lab scripts drive the player the same way. Pads and boxes are always both on, in every mode. Drift mini-boosts push at `TUNING.driftBoostStrength` (0.6) of a pad's strength so corner exits stay controllable.
- **Title screen** is kept calm: Race, mute, track picker (with Random and Grand Prix buttons under it) and PB (hidden until there is one), in one frosted panel (`.title-main` / `.title-more`). Difficulty, Time Trial, Challenge, leaderboard, how to play, kart colour and option chips are on a second view (`#title-more`, "Modes & options", `ui.titleMore()`); e2e opens it with `openMore()`.
- **Random / Grand Prix** (title, under the tracks): Random picks another track and starts a race. Grand Prix (`sim/grandPrix.ts`, `Game.gp`) races every track in `TRACKS` order at the chosen difficulty; points 10/7/5/3 per race, shown under the results (refreshed as rivals finish, banked on "Next race"). Restart keeps the GP; quitting to the menu ends it.
- No UI framework: HUD and menus are plain DOM in `index.html` + `ui/ui.ts` + `src/style.css`.
- **Accessibility:** modals are `role="dialog"` and open through `ui.overlay()` / `ui.show()`, which move focus in, make the rest of `#app` inert and give focus back on close. Option groups are `role="radio"` buttons wired with `wireRadioGroup()` (arrow keys, roving tabindex). A new screen or control must pass the axe scan in e2e. Motion effects must respect `body.reduce-motion` / `ChaseCamera.reduceMotion` (system setting unless the player toggles it).
- **PWA:** `public/manifest.webmanifest`, icons, `favicon.png` and `favicon.ico` from `node scripts/pwa-icons.mjs`, made from `scripts/icon/frame.png`: a real frame of a Dune Canyon race, you and a rival side by side (`scripts/icon-frame.mjs` re-captures it; `frame-dune-bend.png` is a kept alternative), and `public/sw.js` (hand-written, registered in production builds only). Page, manifest and icons are network first (so a new icon reaches people who visited before), `/assets/` cache first. It never caches `/api/`. It finds the assets to cache from the `/assets/...` URLs in `index.html`, so keep the game to static imports or teach it about new chunks. Bump `CACHE` in `sw.js` only if its cache layout changes; normal deploys update themselves.
- TS is strict with `noUncheckedIndexedAccess`; array reads need `!` or a check.

## Tests that guard the game feel

Don't loosen these to get green; fix the tuning or the track instead.

- `tests/track.test.ts`, for every track in `TRACKS`:
  - min corner radius must exceed `width/2 + verge`
  - at least two hairpins and a long straight
  - the loop closes
  - no barrier on the road
  - the autopilot finishes inside the barriers with an average lap of 20–70 s
  - drifting well beats never drifting by more than 2%
- `tests/kartPhysics.test.ts`: acceleration eases in, boosts ramp in and taper out, drift radius suits hairpins and sweepers at any speed, grip steering at top speed is too wide for a hairpin, stall.
- `tests/startBoost.test.ts`: rocket start grading; mashing doesn't help.
- `tests/items.test.ts`: box layout (on road, off hairpins, spread across), pickup/respawn, every box touched counts, max 3, hold fires once, x2/x3 combos (window, strength, faster than singles), fingerprint.
- `tests/raceSim.test.ts`: Easy beatable without drifting, Hard beats a non-drifter, Hard within 2% of an expert (who uses boxes, via `driveLike`).

Add a test with any new mechanic. Add an e2e check for anything that only breaks in a real browser: the phone auto-accelerate bug passed every unit test.

## Git and deploy

- Repo `Bilalm354/kart-racer-3`, default branch `main`. Commit with the session's identity, never as the owner.
- Vercel project `kart-racer-3` (team `bilal-and-haffi`) builds every push to `main` to production at https://kart-racer-3.vercel.app; other branches get preview URLs. `vercel.json`: Vite, `dist/`, immutable cache for `/assets/*`. After pushing, check the deployment reaches READY (Vercel MCP tools, if connected). **When you finish a piece of work, end your message to the owner with a link to play it** (the branch's preview URL, or production for `main`).
- **Production (https://kart-racer-3.vercel.app) is public**, which is the owner's intent: it's the portfolio link, so keep it that way. Preview deployments stay behind Vercel login. The GitHub repo is public.
- Leaderboard: `api/scores.ts` (Vercel function, GET/POST) → Neon via `DATABASE_URL`. The request logic lives in `src/shared/scoresApi.ts` against a `Db` interface (unit tested with a fake). Every POST must carry a replay, which `src/shared/verifyReplay.ts` re-simulates; the score is stored only if the lap times match exactly (~20 ms). Everything the function imports (`src/shared/`, `src/sim/`, `core/physics.ts`, `core/detMath.ts`, the pure track modules) is loaded by Node as ES modules: relative imports there **must end in `.js`**, and nothing there may import three.js or the DOM. `tsc -p api` uses NodeNext resolution and fails on a missing `.js`. Track limits come from the generated `src/shared/trackRules.ts`. Schema: `src/shared/schema.ts`, applied idempotently by the function on first use (`db/migrations/*.sql` in order are the same SQL, kept equal by a test). Without `DATABASE_URL`, GET answers `{configured:false}` and the game uses localStorage. `api/` is typechecked by `tsc -p api`.
- **Challenges** (phase 1 of the plan): `src/shared/challengesApi.ts` (handler against `ChallengeDb`, fake = `challengesMemoryDb.ts`), `challengeRules.ts` (codes: 4 consonants, 3 tries, 7 days, 1 lap), `challengeRank.ts` (best lap, tie → 2nd, 3rd, earliest). Routes `api/challenges/index.ts` (GET `?c=&d=`, POST create) and `api/challenges/attempt.ts`; Neon code in `api/_challengesDb.ts`, shared client + schema-once in `api/_neon.ts` (`_` files aren't routes). Attempts are verified with `verifyReplay(..., { laps: 1, ghost: true })`: the server records the leader's ghost from the replay. A challenge is locked to its ruleset (`status: 'stale'` once the server's changes; an older client is told to reload). Device id is random (`services/challenges.ts`), stored only hashed. Client flow: `ui/challengeFlow.ts` (dialog, lobby, share, results); `game.ts` only adds `GameMode 'challenge'` (1 lap, leader ghost, no mid-try restart).
- **Race the creator** (phase 2): `src/shared/creatorApi.ts` (handler against `CreatorDb`, fake = `creatorMemoryDb.ts`; Neon in `api/_creatorDb.ts`, env wiring in `api/_creator.ts`). Routes `api/creator/index.ts` (GET `?t=TRACK`: owner name, lap, ghost; `creator: true` if header `x-creator-key` is right), `ghost.ts` (POST, key required: re-simulated with `laps: 1`, kept only if faster per track + ruleset; a Time Trial replay counts its first lap), `challenge.ts` (POST: verifies the visitor's lap, needs an owner lap on that track, creates a normal challenge with it as attempt 1 by calling `handleChallenges` with the verdict, then pings). Pings go to every channel set up: an ntfy.sh topic (`NTFY_TOPIC`, optional `NTFY_SERVER`; phone push, tap opens the challenge; this is what the owner uses) and/or `DISCORD_WEBHOOK_URL`. `POST /api/creator/test` with the key sends a test ping. Ping guards: `CREATOR_PINGS=off` or no channel → `off`; 1 per device or IP an hour, 20 a day in total → `limited`; only sent pings are logged (`creator_pings`). Env: `CREATOR_KEY` (≥16 chars, else off), `NTFY_TOPIC`, `DISCORD_WEBHOOK_URL`, `CREATOR_NAME`, `CREATOR_PINGS` (set in Vercel for Production and Preview; values never in the repo). Client: `services/creator.ts` (`?creator=<key>` stored in localStorage, `=off` forgets it; uploads only laps faster than the last accepted), `ui/creatorFlow.ts`; `game.ts` adds `GameMode 'creator'` (1 lap, owner's ghost, restart allowed) and offers challenge/Time Trial laps from the owner's device.
- **Live races** (phase 3): 2 players, 3 laps, no AI fill, rooms by link/code. Server: `party/` (own `package.json`; Cloudflare Worker + one SQLite Durable Object per room code, hibernation WebSockets, no PartyServer dependency). Its rules are pure TS in `src/shared/liveRoom.ts` (reducer over `RoomState`: lobby → countdown → racing → done, rematch, rejoin by per-room token, seat freed after 10 s away in the lobby) and `liveProtocol.ts` (JSON control messages, binary pose frames relayed untouched, a finished race's replay relayed once). Free plan budget and why: see the plan. `.github/workflows/live.yml` deploys `main` → `kart-racer-3-live` and other branches → `kart-racer-3-live-staging` (both `*.bilalm354.workers.dev`), then runs `scripts/live-smoke.mjs` against it; secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Allowed origins are a regex in `party/wrangler.toml`. Client: `services/live.ts` (`liveUrl()` picks the worker by hostname; reconnect; clock offset from the fastest pings), `services/poseBuffer.ts` (interpolate, 0.3 s extrapolation), `ui/liveFlow.ts` (dialog `#live`, lobby, start, checks the rival's replay with `verifyReplay(..., { laps: 3, grid: { size: 2, slot } })`), `GameMode 'live'` in `game.ts`. In the sim: the rival is a `remote` racer whose pose is set before each step (`RaceSim.setRemotePose`), `ghostly` (no kart contact, no boxes, so the player's replay is the same as alone), `takeOver()` hands it to the AI after 10 s without poses; grid seats come from `gridSlot` + `gridSize` (and `runReplay`'s `grid` option). Each player's `hello` carries their kart colour (`PublicSlot.color`, null from older games); the rival drives the colour they picked even if it's yours, and a name tag (`#rival-tag`, `Game.updateRivalTag`) floats over their kart. Codes look the same for challenges and live rooms, so both code boxes take either: the Challenge box tries a challenge, then a live room (`ChallengeHost.tryLive`); the live box and `?r=` try a room, then a challenge (`LiveHost.tryChallenge` → `ChallengeFlow.find`). A live race runs on the wall clock from the room's GO, not on frame time (a slow phone catches up), and doesn't pause. "Challenge Bilal" also opens a live room the visitor waits in; the ping carries its `?r=` link.
- **Ruleset fingerprint** (`sim/ruleset.ts`): a hash of the track shape and pads, `TUNING`, `ITEM_RULES`, and a scripted probe drive through the real sim, so a change to any of those (even code-only) changes it. It's generated into `trackRules.ts`. Personal bests, ghosts, local and global leaderboard rows are all keyed by it: when it changes, old times stop showing (still stored) and the server refuses submissions from an older build. **After any change to tracks, handling, items or sim code, run `npx tsx scripts/gen-track-rules.ts`** (a test fails until you do). That resets the Time Trial boards on purpose; AI-only changes don't.
- Time Trial records an input replay (`sim/replay.ts`: RLE triples; buttons include the item button; every player input, the `?bot` driver's too, is quantized before it reaches the sim, so a re-run is bit-exact) with its ruleset, and sends it with the score. Bump `REPLAY_VERSION` only for a format change or a sim change the ruleset probe can't see; the server only verifies the current version and tells older clients to reload. `npx tsx scripts/verify-replay.ts file.json` verifies a submission from the command line.

## Map of `src/game.ts` (largest file, ~1070 lines)

`main.ts` builds `Game`, awaits `prepare()` (shader precompile), then `start()`. In `Game`:
- `loadTrack` / `selectTrack`: world per track (path, mesh, scenery, walls, palette lighting, PB, ghost, attract race)
- `bindUi` / `toTitle` / `startRace('race'|'timetrial')` / `setPaused`: screen flow, mute/volume/steering settings. The title screen runs an attract `RaceSim` of 4 AI karts
- `frame`: accumulator loop calling `tick`. One `RaceSim.step` for all karts, then ghost and replay recording (time trial only)
- `onSimEvent`: sound, effects, HUD, callouts, results (`showRaceResults` refreshes as rivals finish)
- `render`: interpolation of every kart, camera, ghost, effects
- `watchPerformance`: auto quality

The race logic itself lives in `sim/raceSim.ts` (pure); keep game.ts as glue. If it grows much more, extract the screen flow into its own module first, with no behaviour change.
