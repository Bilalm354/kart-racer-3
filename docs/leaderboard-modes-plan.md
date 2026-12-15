# Leaderboard: every mode, posted automatically

Status: built.

## Decisions (asked and answered)

- **What counts:** best lap only, from Time Trial, races against the bots and online races. This avoids the grid-start problem and makes laps from every mode comparable.
- **Two tabs** per track (changed from "one shared board" once main gained Time Trial ghosts and All tracks):
  - **Time Trial**: as before, 3-lap totals, Ghost buttons, the All tracks board. Time Trial rows only.
  - **Best laps**: best lap per name from every mode, tagged TT, Bots or Online. `GET /api/scores?track=X&board=laps` (`Db.laps`).
  - The setup screen opens Time Trial on its tab and Quick Race on Best laps. Results show the Time Trial board after a Time Trial and Best laps after anything else.
  - Ghosts are served for Time Trial rows only, since a bot race needs its bots to re-run.
- **Bot traffic is part of racing.** A bump that helps you counts. In a race against the bots, the boost-box and drafting chances can make laps faster than in Time Trial. The tags make that visible.
- **AI changes retire bot laps only.** `aiRulesetId` (`sim/ruleset.ts`) fingerprints the rivals' settings plus a probe race per difficulty. It goes in `TRACK_RULES[track].ai`, and bot rows are listed only while it matches. Time Trial and online laps never meet an AI, so they stay.
- **Auto-post:** every finished race (not challenges or the creator's runs) posts by itself when it beats what that name already posted on the track (a better best lap, or for a Time Trial a better total) (`posted:<track>:<ruleset>` in localStorage). A player with no name posts as a made-up "Racer 1234" (`autoName`), and the results' name box renames. `?bot` never auto-posts, so the autopilot can't fill the real board. The board fills up, but a player's slow repeat laps don't flood the server's rate limit or CPU.

## How it is checked

- The submission carries `mode` (`tt` | `bots` | `online`), plus `difficulty` for bots and `slot` (grid seat) for online.
- `verifyOptionsFor` (`shared/scoresApi.ts`) turns that into `runReplay` options. Bots: the same `rivalSpecs` are re-simulated, with Easy's rubber band. Online: a 2-kart grid from the seat. The live rival is ghostly, so the player's run is the same as alone.
- Online races always have `LIVE_LAPS` (3) laps.
- Schema 0005 adds `mode` (default `tt`) and `ai` to `scores`, plus an index on best lap.

## Costs

- A bot race takes about 4× the CPU of a time trial to verify (four karts, about 0.3 s). This is bounded by the same rate limit.
