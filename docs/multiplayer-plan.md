# Multiplayer plan

Decided with the owner on 2026-12-14. Async first, live later. Phases 1 and 2 are merged to `main` (2026-12-14). Phase 3 is built (see its section); it merges once the owner has raced it on two phones.

## Decisions

| Topic | Decision |
|---|---|
| Live or async | Async challenges first (phases 1–2), live races later (phase 3) |
| Identity | Name + random device ID in localStorage. No accounts |
| Challenge format | Multiplayer Time Trial: each player gets **3 attempts**, an attempt is **1 lap from a standing start** |
| Winning | **Best single lap**; a tie goes to the second-best lap, then the third, then whoever set it first |
| Window | A challenge stays open **7 days** |
| Ghosts | While driving you see the current leader's best-lap ghost |
| Sharing | Link `?c=K7QX` opened with the phone's share sheet (`navigator.share`, copy fallback) + a 4-letter code typed in on the title screen |
| Menu | New **Challenge** button on the title screen: Create challenge, Race the creator, My challenges |
| Race the creator | Visitor races the owner's best lap on the chosen track (uploaded automatically from the owner's device), then can tap **Challenge Bilal** |
| Owner ping | **ntfy.sh push** to a secret topic (changed from Discord on 2026-12-14: no setup on the owner's side beyond the app). Discord webhook still supported. "X challenged you on <track>: <time>", tap opens the challenge |
| Ping spam guards | Rate limit per visitor (1/hour, 20/day in total) · only after finishing a lap against the ghost · server on/off switch (`CREATOR_PINGS=off`). No quiet hours |
| Live rooms (phase 3) | **2 players** only. PartyServer on Cloudflare (confirmed 2026-12-14), 3 laps, link/code rooms, no AI fill |
| Merging | Owner reviews a preview link before each phase merges to `main` |

## How it fits the existing code

- Every attempt is a Time Trial replay (`sim/replay.ts`) verified on the server by `shared/verifyReplay.ts`, so challenge times can't be faked. One-lap runs need `laps: 1` support in the replay verifier and the score rules.
- A challenge is locked to the ruleset it was created under (`sim/ruleset.ts`). If the rules change, a player on an older build is told to reload; players on a newer build see "this challenge used older rules" and it can't take new attempts.
- Ghosts already exist (`sim/ghost.ts`, 20 Hz). The leader's ghost is stored as JSON with their best attempt.
- No new runtime dependency in phases 1–2 (Discord webhook is one `fetch` from the API).

## Phase 1: async challenges (done, merged)

Notes from building it: codes use 20 consonants (no vowels, so no words); attempt numbers are assigned by the server; the leader ghost is recorded server-side from the verified replay instead of being uploaded; a try can be quit but not restarted mid-lap (a reload still escapes it: real enforcement would need a server-issued start token).

1. **Schema + API** (`src/shared/challengesApi.ts` against the `Db` interface, `api/challenges.ts`, migration `0003_challenges.sql`, mirrored in `schema.ts`)
   - `challenges`: code (4 letters, no look-alike letters), track_id, ruleset, creator name + device hash, created_at, expires_at (+7 days)
   - `challenge_attempts`: challenge code, player name + device id hash, attempt number 1–3, lap_ms, replay, ghost, created_at. Unique (code, device, attempt)
   - `POST /api/challenges` create · `GET /api/challenges?c=CODE` board + leader ghost · `POST /api/challenges/attempt` verify the replay, then store it
   - Server enforces: max 3 attempts per device, not expired, ruleset matches, IP rate limit as `scores` does
   - Unit tests with the fake `Db`: ranking (best lap, tie → 2nd best), attempt cap, expiry, ruleset lock
2. **Ranking** in pure TS (`src/shared/challengeRank.ts`) shared by client and server, with tests
3. **UI**: title-screen Challenge button → Create (pick track) → share sheet / code. Join by link or code. Lobby shows board, attempts left, time left. Driving = Time Trial with 1 lap and the leader's ghost. Results show your attempts and the board, plus **Try again (n left)** and **Share**
   - "My challenges" list from localStorage (codes you created or joined)
   - Axe-clean, keyboard + touch playable, reduced motion respected
4. **e2e**: create a challenge, open the link in a second browser context, do an attempt in each, check the board order
5. Update `CLAUDE.md` (new modules, API, schema) and `README.md`

## Phase 2: race the creator + Discord ping (done, merged)

Notes from building it: the upload route is `POST /api/creator/ghost` (with `GET /api/creator?t=` and `POST /api/creator/challenge`, all in `src/shared/creatorApi.ts`). The owner's laps are uploaded as replays and re-simulated, never as ghosts; a Time Trial counts its first lap (a standing start too). "Challenge Bilal" still makes the challenge when the ping is rate limited or off, and tells the visitor to share the link instead. Name comes from env `CREATOR_NAME` (default Bilal).

1. **Creator device**: visiting `?creator=<secret>` once stores the key; the owner's PBs then upload to `POST /api/creator-ghost` (key checked against env `CREATOR_KEY`). Stored per track + ruleset
2. **Race the creator**: title → Challenge → Race the creator → track → 1-lap run against that ghost. After a finished lap: **Challenge Bilal** creates a normal challenge with the visitor's lap as attempt 1
3. **Ping**: the API posts to env `DISCORD_WEBHOOK_URL`, with the guards above. Message text has no personal data beyond the name the player typed
4. Tests: guard logic (rate limit, off switch, lap required) with a fake clock and fake webhook
5. Owner setup steps (in the PR description): create the Discord webhook, add `DISCORD_WEBHOOK_URL`, `CREATOR_KEY`, optional `CREATOR_PINGS` in Vercel, open the creator link on your phone

## Phase 3: live 2-player races (built 2026-12-14)

Decided with the owner: **Cloudflare** (Durable Objects on the owner's own free account), **3 laps**, rooms by **link/code only** (no public queue), **just the 2 players** (no AI fill).

### Free limits (checked 2026-12-14, cloudflare-docs source on GitHub)

- Workers Free: 100,000 Worker requests/day, 10 ms CPU per Worker request.
- Durable Objects (DO) Free: 100,000 requests/day (each *incoming* WebSocket message is one; outgoing are free), 13,000 GB-s/day duration (128 MB per object, so ~29 room-hours/day), SQLite-backed DOs only, 5 GB storage, 100k rows written/day. Idle (hibernatable) rooms cost no duration. Limits reset 00:00 UTC; over a limit, DO calls fail.
- Paid DO billing counts 20 incoming messages as 1 request; the docs don't say whether the free daily cap does. Budget assumes it doesn't.
- PartyKit development moved to `cloudflare/partykit` as **PartyServer** (runs on your own account); the hosted partykit.dev cloud looks legacy.
- Fallback considered: Supabase Realtime free = 200 concurrent, 100 msg/s, 2M messages/month (~280 races/month). Worse.
- **Budget:** a 3-lap race (~2.5 min with lobby), 2 players at ~6.7 msg/s ≈ 2,000 incoming messages and ≈ 19 GB-s. Worst case ~50 races/day, ~650 if the 20:1 ratio applies. When the server refuses, the client says "Live races are busy" and offers a ghost race / async challenge.

### Design

- **Server:** a Cloudflare Worker in `party/` with one PartyServer room (DO) per race, using the hibernation WebSocket API. Room logic is pure TS in `src/shared/liveRoom.ts` against a socket interface (tested with fakes, same pattern as `challengesApi.ts`). Deployed by GitHub Actions with `wrangler`: `main` → production worker, other branches → one staging worker that preview builds point at. `scripts/dev-live.ts` runs the same room logic in Node for `npm run dev` and e2e.
- **Client:** native `WebSocket` with our own reconnect (no new client dependency, ~3 KB). `services/live.ts` (connection, clock sync), `ui/liveFlow.ts` (create/join, lobby, results), `GameMode 'live'` in `game.ts`.
- **Protocol:** small binary frames. Poses sampled at 20 Hz like ghosts (x, z, yaw, drift, speed, race progress), sent 3 per frame every 150 ms. Control messages (join, ready, go, finish, leave) as short JSON.
- **Start:** 5 pings to estimate the server clock offset, then the room sends a GO time ~3 s ahead so both countdowns end within ~50 ms. After GO each phone runs its own `RaceSim` with fixed steps as today.
- **Rival:** not a racer in the local `RaceSim` (no kart contact). Drawn ~200 ms behind real time by interpolating buffered poses, extrapolated from speed for up to 300 ms if packets stop. Feeds the race strip, gap readout and place.
- **Result:** the live finish order is provisional. Each phone POSTs its replay to Vercel `POST /api/live/result` (room code + `verifyReplay(..., { laps: 3 })`); the result screen polls until both are verified (30 s timeout) and shows ✓. Live results are stored per room for 7 days and don't go on the Time Trial boards.
- **Disconnect:** 10 s reconnect grace (rival frozen, then extrapolation stops). After that the local phone adds an AI racer at the rival's last pose and lap progress (new `RaceSim.addRacer`, with a test) and marks the result "(AI)".
- **Race the creator, live:** the ping also carries a live link `?r=CODE`. The visitor's results screen shows "Waiting for Bilal" for 10 minutes; if the owner joins they race 3 laps live, otherwise it stays an async challenge.
- **Abuse limits:** 4-consonant room codes (same alphabet as challenges), 2 sockets per room, frames over 1 KB or over 20/s per socket dropped, room closes after 10 idle minutes (DO alarm). No personal data beyond the typed name.

### Changes made while building (2026-12-14)

- **No PartyServer:** the worker uses Durable Objects' own hibernation WebSocket API directly (~150 lines, no dependency). `party/` has its own `package.json` (wrangler, workers types).
- **Results checked on the phones, not on Vercel:** at the finish each phone sends its replay through the room (one message), and the rival's phone re-simulates it with `verifyReplay(..., { laps: 3, grid: { size: 2, slot } })`. Same proof, but no new API route, table or migration. Live results aren't stored.
- **No Node mock server:** `wrangler dev` runs the real worker locally (port 8790) for `npm run dev` and e2e.
- **Wall clock:** a live race steps the sim from the room's GO time, not from frame time, so a slow phone catches up instead of falling behind (the first e2e run had two browsers 277 ms apart; now ~30 ms).
- **Grid:** each phone puts both karts on a 2-kart grid by seat (`gridSlot`), and replays of a live race verify from that seat.
- Pause in a live race opens the menu but the race goes on (the kart coasts).
- Worker URLs: `kart-racer-3-live.bilalm354.workers.dev` (production, from `main`), `kart-racer-3-live-staging.bilalm354.workers.dev` (every other branch). The game picks one by hostname.

### Tickets

1. [x] `src/shared/liveRoom.ts` + `liveProtocol.ts` (encode/decode, state machine: lobby → countdown → racing → finished, limits) with unit tests
2. [x] `party/` worker + `wrangler.toml` + GitHub Actions deploy (prod + staging) (`wrangler dev` instead of `scripts/dev-live.ts`)
3. [x] Client: `services/live.ts` (reconnect, clock sync), pose buffer/interpolation (pure, tested), rival kart render
4. [x] `GameMode 'live'`, `ui/liveFlow.ts` (Challenge menu → Live race: create, share link/code, join, lobby, results), axe-clean, touch + keyboard
5. [x] Remote racers (`setRemotePose`) + AI takeover (`takeOver`) on disconnect, with tests (the takeover was removed on request, Dec 2026: a dropped racer is DNF)
6. [x] Both results verified, by each phone re-simulating the other's replay (no API or migration, see above)
7. [x] Race the creator live link + 10-minute wait
8. [x] e2e: two contexts race 3 laps live via `wrangler dev` (autopilot), disconnect one, check AI takeover and verified result
9. [x] Update `AGENTS.md` and `README.md`

### Phase 3.1 (2026-12-14)

- [x] The rival's boosts and drift sparks show: pose frames v2 add drift charge and boost (time, power, strength); v1 frames from older games still decode
- [x] Change track between races (lobby "Next race" picker or results → Change track), from either seat; everyone re-readies
- [x] Live Grand Prix: every track in order, 10 / 7 points per race by reported finish time, standings in the lobby and results, a fresh GP after the last
- [x] "Invite <creator>" in the live lobby while alone: `POST /api/creator/invite` pings with the room link, same rate limits as challenge pings
- [x] Title: Race bots, Live race and Time Trial on the first view; after a Time Trial, "Challenge <creator>" with its first lap

### Owner setup (done 2026-12-14)

1. Create a free Cloudflare account: https://dash.cloudflare.com/sign-up (an account needs your sign-up)
2. Create an API token with the "Edit Cloudflare Workers" template: https://dash.cloudflare.com/profile/api-tokens
3. Add it as repo secret `CLOUDFLARE_API_TOKEN`, plus `CLOUDFLARE_ACCOUNT_ID` (shown on the dashboard's Workers page): https://github.com/Bilalm354/kart-racer-3/settings/secrets/actions/new (a secret value must not pass through chat). The deploy workflow does the rest; the game finds the worker by hostname, so no Vercel env is needed.

## Hand-off prompts

**Phase 1:**
> Read AGENTS.md and docs/multiplayer-plan.md. Build Phase 1 (async challenges) exactly as the plan says, ticket by ticket, with tests. Run lint, typecheck, test, build and the e2e smoke test. Push to a branch, send me the preview link, and ask before merging to main.

**Phase 2:**
> Read AGENTS.md and docs/multiplayer-plan.md. Phase 1 is merged. Build Phase 2 (race the creator + Discord ping). Give me numbered setup steps with direct links for the Discord webhook and the Vercel env vars. Send the preview link and ask before merging.

**Phase 3:** built in one session (see above).
