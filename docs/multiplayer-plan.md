# Multiplayer plan

Decided with the owner on 2026-12-14. Async first, live later. Phases 1 and 2 are merged to `main` (2026-12-14). Phase 3 is next; tick tickets off as they merge.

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
| Live rooms (phase 3) | **2 players** only. Service to confirm at phase 3: PartyKit (Cloudflare) preferred |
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
5. Update `AGENTS.md` (new modules, API, schema) and `README.md`

## Phase 2: race the creator + Discord ping (done, merged)

Notes from building it: the upload route is `POST /api/creator/ghost` (with `GET /api/creator?t=` and `POST /api/creator/challenge`, all in `src/shared/creatorApi.ts`). The owner's laps are uploaded as replays and re-simulated, never as ghosts; a Time Trial counts its first lap (a standing start too). "Challenge Bilal" still makes the challenge when the ping is rate limited or off, and tells the visitor to share the link instead. Name comes from env `CREATOR_NAME` (default Bilal).

1. **Creator device**: visiting `?creator=<secret>` once stores the key; the owner's PBs then upload to `POST /api/creator-ghost` (key checked against env `CREATOR_KEY`). Stored per track + ruleset
2. **Race the creator**: title → Challenge → Race the creator → track → 1-lap run against that ghost. After a finished lap: **Challenge Bilal** creates a normal challenge with the visitor's lap as attempt 1
3. **Ping**: the API posts to env `DISCORD_WEBHOOK_URL`, with the guards above. Message text has no personal data beyond the name the player typed
4. Tests: guard logic (rate limit, off switch, lap required) with a fake clock and fake webhook
5. Owner setup steps (in the PR description): create the Discord webhook, add `DISCORD_WEBHOOK_URL`, `CREATOR_KEY`, optional `CREATOR_PINGS` in Vercel, open the creator link on your phone

## Phase 3: live 2-player races (later)

- Each phone simulates its own kart and sends its pose ~15×/s; the rival is drawn by interpolating between updates, like a ghost. No kart contact, so no shared physics is needed
- Finish order comes from verified replays, not from the live stream
- "Race the creator" upgrades to live if the owner opens the ping link within ~10 minutes
- Disconnect: the rival's kart is taken over by the AI and the result is marked as such
- Service: PartyKit (now part of Cloudflare; runs on Durable Objects, which the Cloudflare free plan includes). Check current free limits before starting. Fallback: Supabase Realtime

## Hand-off prompts

**Phase 1:**
> Read AGENTS.md and docs/multiplayer-plan.md. Build Phase 1 (async challenges) exactly as the plan says, ticket by ticket, with tests. Run lint, typecheck, test, build and the e2e smoke test. Push to a branch, send me the preview link, and ask before merging to main.

**Phase 2:**
> Read AGENTS.md and docs/multiplayer-plan.md. Phase 1 is merged. Build Phase 2 (race the creator + Discord ping). Give me numbered setup steps with direct links for the Discord webhook and the Vercel env vars. Send the preview link and ask before merging.

**Phase 3:**
> Read AGENTS.md and docs/multiplayer-plan.md. Phases 1–2 are merged. Check PartyKit/Cloudflare's current free limits, then propose the Phase 3 design for live 2-player races before writing code.
