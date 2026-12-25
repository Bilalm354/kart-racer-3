# Kart Racer 3

**▶ Play: [kart-racer-3.vercel.app](https://kart-racer-3.vercel.app)** (phone or desktop, nothing to install)

A playful low-poly arcade kart racer that runs in the browser. Drift to charge boosts, grab boost boxes and fire them when you like, nail the rocket start and beat seven CPU rivals, or chase your own ghost in Time Trial. A **new track is generated every day** with its own leaderboard, and you can **race friends live** (2 to 4 players, by link or code) or challenge them to beat your time. Every race is 3 laps (the daily is 1), and its total goes on the global leaderboard by itself, tagged Time Trial, CPU or Online. Paint your kart in the Garage, or mess about in the Paddock, a playground with ramps, a pond jump and mini games.

<p align="center">
  <img src="docs/gameplay.webp" alt="A race on a phone: a pink double boost, then drifting through the corners past rivals on a snowy mountain track" width="320">
</p>

<p align="center">
  <img src="docs/phones.jpg" alt="Title screen and a race in portrait on a phone" height="360">
  <img src="docs/podium.jpg" alt="Results screen with a podium and standings" height="360">
</p>

TypeScript · three.js · Vite · Vercel Functions · Neon Postgres · Vitest · Playwright. No model, texture or audio files: karts, tracks, scenery and sound are all generated in code, so the whole game is **~240 KB gzipped** and starts in under two seconds on a throttled phone.

## Play

- **Phone (portrait or landscape):** the kart accelerates for you. Drag the stick in the bottom-left to steer, hold **DRIFT** through corners, **BRAKE** to slow down (hold it when stopped to reverse off a wall), **BOOST** to fire a stored boost, **LOOK BACK** to see who's behind. Tap **BOOST** right on **GO!** for a rocket start (it pulses during the countdown). Settings offer a fixed or floating stick. A full-screen button appears where the browser supports it.
- **Desktop:** the kart accelerates for you too. <kbd>←</kbd>/<kbd>→</kbd> steer, <kbd>↓</kbd> brake. Hold <kbd>Space</kbd> while turning to drift and release to boost, <kbd>Shift</kbd> fires a stored boost, <kbd>A</kbd> looks back, <kbd>Esc</kbd> pause, <kbd>R</kbd> restart. A key guide stays in the corner while you race. Press <kbd>Shift</kbd> on **GO!** for a rocket start (too early and you stall).
- **Sound:** mute from the HUD, pause menu or title screen; separate Music, Engine and Effects volumes.

**Easy to pick up:** on Easy every kart runs a little slower and the barriers are soft, and the kart never needs a throttle on a phone. **Hard to master:** a drift charges through three spark colours (blue, orange, purple), each a longer, stronger boost. Steering into the drift charges faster but tightens the line, and linking one drift into the next boosts harder still. On Hard you need clean drifts *and* a rocket start to win. **Boost boxes** sit in loose groups across the road: grab every one you can steer through, up to three stored. Tap boost again quickly to chain them into a faster **X2** and then **X3** boost, which burns pink, then purple. Four tracks, each with its own scenery and music: **Meadow Loop** (two hairpins and a long straight), **Dune Canyon** (sunset switchbacks), **Jungle Ruins** (the small one: a Monaco-style street lap through temple ruins, with the Loews and Rascasse hairpins, a pool chicane and a stone-arch tunnel) and **Alpine Pass** (the big one, in the snow: Suzuka's S-curves, Maggotts-Becketts, Istanbul's three-apex Turn 8 and a Parabolica onto the straight).

## How it works

```
 keyboard / touch           AI rivals (autopilot)          input replay
        \                         |                         /
         v                        v                        v
  sim/raceSim.ts   every kart stepped together at a fixed 60 Hz, deterministic
    ├─ sim/kartPhysics.ts  arcade handling: eased throttle, grip, radius-based drift, boosts
    ├─ core/physics.ts     collision: kart circle vs barrier capsules, slide along walls; kart-to-kart pushes
    ├─ sim/race.ts         countdown, ordered checkpoints, laps, timing, placings
    └─ sim/startBoost.ts   rocket start: BOOST pressed on GO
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

**A leaderboard the server checks by re-running your race.** `/api/scores` doesn't trust the time the browser sends. It replays the submitted inputs through the same simulation in Node (about 20 ms for three laps) and stores the score only if the lap times come out identical (`src/shared/verifyReplay.ts`). An edited time, or inputs that never reach the finish line, get a 422 with the reason. The CPU each submission can cost is capped: the simulation stops a second after the claimed finish.

For that to work, a race recorded on an iPhone has to replay the same in Node, to the bit. JavaScript only guarantees exact results for `+ − × ÷` and `Math.sqrt`. `Math.sin`, `cos`, `atan2`, `exp` and `pow` are "implementation-approximated", so Safari's engine and Chrome's (and Node's) may round the last bit differently, and over 7,000 steps one bit can move a lap time. So the simulation does its maths with `core/detMath.ts`, which builds those functions from exact operations only (fdlibm's polynomials; within a couple of ulps of `Math`). The track spline is a port of three.js's centripetal Catmull-Rom that matches it to 3×10⁻¹⁴ m, with `pow(d², 0.25)` replaced by `√√d²`. A test fails if anyone uses a non-deterministic `Math` function, `**` or three.js in the sim, and `tsc -p api` checks everything the function imports with Node's own module rules. The E2E run drives a Time Trial in Chromium, and the replay has to verify in Node before the game shows "Saved".

**Data-driven tracks.** A track is a list of turtle-style pieces (`straight 260`, `left 180° r17`, …) plus width, colours, pads and theme (`track/tracks.ts`). From that one definition the code builds:
- the spline;
- the road mesh, curbs and barriers (pulled in on tight bends so they never cut the road);
- the colliders and checkpoints;
- an elastic-band **racing line** for the AI;
- the mini map on the track picker;
- the server's minimum plausible lap time.

**AI rivals on the same physics as you.** Each rival runs a pure-pursuit autopilot along the racing line. It plans braking from the curvature ahead and decides when to drift and when to release. Each of the seven has one habit you can learn (one slides through everything, one brakes late, one moves across to defend, one leans on you, one saves three boosts for a late X3). Difficulty is a small table of speed, pace, drift skill, contact and rocket-start odds (`sim/rivals.ts`), tuned by racing stand-in players headlessly (`scripts/race-lab.ts`). On Easy, and only there, the pack waits for you.

**Tests that encode game feel.** 109 unit tests, many of which are design rules rather than code checks:

| Rule | Where |
|------|-------|
| Every corner is wider than the road, every track has two hairpins and a long straight, and no barrier sits on the road | `tests/track.test.ts` |
| A driver who drifts well beats one who never drifts | `tests/track.test.ts` |
| Zigzagging down a straight never beats driving straight | `tests/kartPhysics.test.ts` |
| Grip steering at top speed is too wide for a hairpin, so you must drift or brake | `tests/kartPhysics.test.ts` |
| Acceleration eases in, boosts ramp in and taper out, and the drift circle feels the same at any speed | `tests/kartPhysics.test.ts` |
| A sloppy first-timer usually wins on Easy; Hard beats anyone who doesn't drift; Expert beats a careful drifter but stays within reach of a very quick one | `tests/raceLevels.test.ts` |
| Every rival's habit is measurable, not just described | `tests/rivals.test.ts` |
| Mashing the start doesn't help | `tests/startBoost.test.ts` |
| The server rejects impossible laps, bad names and floods | `tests/scores.test.ts` |
| A submitted replay must reproduce its lap times exactly, or it's rejected | `tests/replay.test.ts`, `tests/scores.test.ts` |
| The sim only uses maths that every JS engine computes to the same bits | `tests/determinism.test.ts` |

`scripts/sim-lab.ts`, `race-lab.ts` and `track-lab.ts` print lap times, drift counts and track plans while tuning.

**End-to-end on emulated phones.** `e2e/smoke.mjs` drives the production build in Chromium (Playwright) as:
- a desktop with a keyboard;
- an iPhone in portrait and in landscape;
- a Pixel 7 in portrait.

It checks real touch steering with no autopilot, a keyboard rocket start, drift, pause, kart counts and the tracks. It also checks accessibility and the installable app (below). With `FULL=1` it also races three laps to the podium and submits both that race and a Time Trial with their replays, which the server-side verifier has to accept. It fails on any console error. This caught bugs no unit test could, such as a phone kart that wouldn't accelerate.

**A small, careful backend.**
- `api/scores.ts` is the only code that talks to the database.
- The request logic (`src/shared/scoresApi.ts`) is plain web `Request`/`Response` against a `Db` interface, so it's unit tested with a fake.
- It validates the track, the name and the lap count, and checks each lap against a per-track physical minimum generated from the track data.
- It rate-limits by a salted SHA-256 of the IP; the raw IP is never stored.
- Without a database, the game quietly keeps scores on the device.

**Performance.** The build has:
- instanced trees and barriers, merged scenery props, snow that falls in the vertex shader and pooled particles;
- shaders precompiled before the first frame;
- automatic quality scaling (resolution, then shadows) when the frame rate drops.

Lighthouse (mobile): Accessibility 100, Best Practices 100, SEO 100, First Contentful Paint 1.7 s, CLS 0. The Performance score is limited by "blocking time" from the live 3D title screen, which the headless test machine renders on the CPU; measure on a real device.

**Built with AI assistance.** I developed this with [Claude Code](https://claude.com/claude-code) as a pair programmer, working in phases: brief, implement, test, look at the screenshots, ship. I set the design goals and acceptance criteria ("two hairpins", "Easy must be beatable by a novice", "replays must be bit-exact"). Claude wrote most of the code and the tests that hold it to those goals, and every change went through lint, typecheck, unit tests, the phone E2E run and a look at the screenshots before deploying. `AGENTS.md` is the project brief that keeps new sessions consistent.

**Accessible menus.** Every screen is scanned with [axe-core](https://github.com/dequelabs/axe-core) in the E2E run, and any serious or critical issue fails it. The scan covers the title, the setup screens (with the leaderboard), Settings, How to play, the pause menu and the results. The E2E run also drives the menus from the keyboard alone:
- the Difficulty and Track groups are ARIA radio groups (one Tab stop, arrow keys to choose);
- dialogs take focus when they open, make the screen behind them inert, close with <kbd>Esc</kbd>, and give focus back to the button that opened them;
- a race starts, drives and pauses with no mouse.

**Reduced motion.** The game follows the system's *reduce motion* setting, and a menu toggle overrides it. With it on there's no camera shake, the field of view barely changes with speed, the boost vignette is off, and UI animations stop. Callouts fade instead of zooming, so they still show for their full time. Drift charge never depends on colour alone: the HUD meter fills one, two or three bars.

**Installable, and plays offline.** A web manifest with generated icons (`scripts/pwa-icons.mjs` makes them from a real frame of a race, including a maskable one for Android) and a small hand-written service worker (`public/sw.js`). Since the whole game is one HTML file, one script and one stylesheet, caching those is enough to play offline:
- the page is network-first, so a new deploy shows up on the next visit;
- hashed `/assets/` files are cache-first, and ones an older deploy used are deleted;
- `/api/` is never cached, and offline scores stay on the device.

The E2E run asks Chrome whether the game is installable (`Page.getInstallabilityErrors`), then reloads it with the network off.

## Project layout

```
src/
  sim/       kartPhysics, raceSim, race, autopilot, rivals, startBoost, replay, ghost   (pure)
  track/     tracks (data), trackPath, walls, racingLine, pads, buildTrack             (pure, except buildTrack)
  core/      physics (collision), detMath (bit-exact sin/cos/exp…), input
  render/    three.js: karts, scenery (meadow / canyon / jungle / alpine), camera, effects
  ui/        DOM HUD and screens
  shared/    rules shared by the game and the API (no browser or Node APIs)
  services/  leaderboard (API + localStorage fallback), challenges + live race clients, settings storage
api/         Vercel Functions: /api/scores, /api/challenges, /api/creator
party/       live race rooms: a Cloudflare Worker with one Durable Object per room
db/          SQL migrations
tests/       Vitest unit tests        e2e/  Playwright smoke test        scripts/  tuning labs
```

## Develop

```bash
npm install
npm run dev        # http://localhost:5173 (no /api/scores here: scores stay on the device)
npx tsx scripts/dev-api.ts   # optional: challenges + creator API in memory, proxied by npm run dev
(cd party && npm ci && npm run dev)   # optional: live race rooms on :8790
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

## Visitor counts

The live site counts visits, races started, races finished and scores saved with Vercel Web Analytics: no cookies, and no names, times or codes are sent (`src/services/analytics.ts`).

## Global leaderboard (optional)

Without a database, times are saved on the player's device. To share one leaderboard:

1. In Vercel, open the project → **Storage** → **Create Database** → **Neon** → pick a region near `iad1` → **Connect** to `kart-racer-3` for all environments. This adds `DATABASE_URL` to the project.
2. Optional: add `SCORES_IP_SALT` (any random string) under Settings → Environment Variables.
3. Redeploy. The API creates its `scores` table itself on first use (`src/shared/schema.ts`, same as `db/migrations/0001_scores.sql`), so there's nothing to run by hand. `GET /api/scores?track=meadow-loop` should return `{"entries":[]}` instead of `{"configured":false,...}`.

The same database holds **challenges** (`challenges` and `challenge_attempts`, `db/migrations/0003_challenges.sql`) and the creator's runs and pings (`db/migrations/0004_creator.sql`; `0006` made both 3 laps), also created on first use.

Every finished race posts its 3-lap total (Time Trial, against the bots, or online) when it beats the player's last one; the board ranks totals and tags each row with its mode. A bot race is verified by re-running the bots too, and bot races retire when the AI is retuned (a separate AI fingerprint). Time Trial rows carry a ghost: the whole run, re-simulated from its replay (`GET /api/scores?run=<id>`). The track limits the server checks are generated from the track data (`npx tsx scripts/gen-track-rules.ts`, kept in sync by a test).

## Challenges

**Challenge a friend** on a Time Trial's results creates a 4-letter code on a track (shared with the phone's share sheet as a `?c=CODE` link, or typed in). Everyone who opens it races 3 laps against the leader's whole-run ghost, as often as they like (a per-IP rate limit is the only cap). Best total wins; a tie goes to whoever set it first (`src/shared/challengeRank.ts`, shared by game and server). A challenge is open for 7 days and locked to the ruleset it was made under.

Each try is a replay the server re-simulates (`POST /api/challenges/attempt`), and the leader's ghost is recorded by the server from that replay, so neither the time nor the ghost can be faked. Players are a name plus a random device id in localStorage (stored only as a salted hash), no accounts. Locally, `npx tsx scripts/dev-api.ts` serves challenges from memory and `npm run dev` proxies to it.

## Race the creator

**Race the creator** (in a challenge's All challenges list) puts you on a track against the best run of the person who made the game: 3 laps, their ghost alongside. Afterwards, **Challenge Bilal** turns your run into a normal challenge (it counts as your first try) and sends the owner a phone push with the link.

- The owner's runs come from their own device: opening the game once with `?creator=<CREATOR_KEY>` marks it, and from then on its fastest 3-lap runs (Time Trials, challenge tries, races against itself) are re-simulated by the server and kept per track (`POST /api/creator/ghost`).
- Pings (`POST /api/creator/challenge`, `src/shared/creatorApi.ts`) need a finished, verified run against the owner's ghost, are limited to one per visitor an hour and 20 a day in total, and stop with `CREATOR_PINGS=off`. The message carries only the name the player typed.
- Server env: `CREATOR_KEY` (a long random string) and where pings go: `NTFY_TOPIC` (an [ntfy.sh](https://ntfy.sh) topic: a free push app, no account) and/or `DISCORD_WEBHOOK_URL`. Optional `CREATOR_NAME` (default Bilal) and `CREATOR_PINGS`. `POST /api/creator/test` with the key sends a test ping.

## Driving school

Nine short drills that teach drifting and boosting: first drift, a hairpin, a big charge, a flick, linked S-bends, rocket starts, X2 and X3 combos, a box run and a final lap. Each gives one to three stars. **Watch** has the example driver do it in your kart with its hands on the buttons, and its ghost drives beside you when it's your turn. A coach talks you through until your first star.

## Live races

**Play online** (on the title screen) races up to 3 friends at the same time: two to four phones, 3 laps, side by side (karts pass through each other). One creates a room and shares its `?r=CODE` link. The track pick goes round the room (the creator first), everyone presses Ready, a 5 s "Race starting" banner counts down and every phone is pulled to the grid together. While waiting you can drive practice laps (the Paddock playground or any track, friends on the same map show up) or restyle your kart in the Garage; finish early and you watch the others until everyone is home.

**The Paddock** is a sunset playground to drive round while you wait (or any time: Settings, Free drive). A wide ring road round an open plaza: a ramp jump over a duck pond (you need a boost to clear it), kicker ramps, a donut pad, a pad that keeps your tyre marks in rainbow paint, bowling pins, a loop that isn't open yet, a drift chain meter, and three mini games you start by driving through their gate: cone slalom, drift zone and parking. Your bests show on signs.

- Each phone runs its own simulation and sends its kart's position 20 times a second, three at a time; the rival is drawn a quarter second behind, interpolated like a ghost. The rooms are a Cloudflare Worker with one Durable Object per room (`party/`), whose rules are shared TypeScript (`src/shared/liveRoom.ts`).
- At the finish each phone sends its input replay through the room, and the other phones re-simulate it to check the time, the same proof the leaderboard uses.
- If a rival drops out for 10 seconds, the AI drives their kart to the line and the result says so.
- Whoever's pick it is chooses a track, or a **live Grand Prix** over every track (10 / 7 / 5 / 3 points). The rival's boosts and drift sparks show as they happen.
- While you're still racing, a banner says who finished and how far behind you are. Each rival's checked run is kept as a ghost you can race in Time Trial, the lobby shows your record against each friend.
- **Play Bilal** on the online home creates a room and pings the game's creator with its link.
- After **Challenge Bilal** (from a race against Bilal's ghost or after a Time Trial), the visitor waits in a live room for 10 minutes; the ping (phone push or Discord) carries its link.

## Roadmap

- **Multiplayer**, see `docs/multiplayer-plan.md`: async challenges, race the creator and live 2-player races are in.
- **More tracks** from the piece-based format, maybe a simple in-browser track editor that shares a track as a URL.
- **Items and hazards**, gamepad support.

## Deploy

Vercel builds every push to `main` (`vercel.json`: Vite, `dist/`, immutable caching for hashed assets; `api/` becomes serverless functions). GitHub Actions runs lint, typecheck, tests and the build on every push and PR, and deploys the live race worker to Cloudflare (`main` to production, other branches to staging) and smoke-tests it.
