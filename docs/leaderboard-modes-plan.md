# Leaderboard: every mode, posted automatically

Status: built.

## Decisions (asked and answered)

- **What counts:** best lap only, from Time Trial, races against the bots and online races. This avoids the grid-start problem and makes laps from every mode comparable.
- **One shared board** per track and ruleset, ranked by best lap, one row per name. Each row shows a tag: TT, Bots or Online.
- **Bot traffic is part of racing.** A bump that helps you counts. In a race against the bots, the boost-box and drafting chances can make laps faster than in Time Trial. The tags make that visible.
- **AI changes retire bot laps only.** `aiRulesetId` (`sim/ruleset.ts`) fingerprints the rivals' settings plus a probe race per difficulty. It goes in `TRACK_RULES[track].ai`, and bot rows are listed only while it matches. Time Trial and online laps never meet an AI, so they stay.
- **Auto-post:** every finished race (not challenges or the creator's runs) posts its best lap by itself when it beats what that name already posted on the track (`posted:<track>:<ruleset>` in localStorage). A player with no name posts as a made-up "Racer 1234" (`autoName`), and the results' name box renames. `?bot` never auto-posts, so the autopilot can't fill the real board. The board fills up, but a player's slow repeat laps don't flood the server's rate limit or CPU.

## How it is checked

- The submission carries `mode` (`tt` | `bots` | `online`), plus `difficulty` for bots and `slot` (grid seat) for online.
- `verifyOptionsFor` (`shared/scoresApi.ts`) turns that into `runReplay` options. Bots: the same `rivalSpecs` are re-simulated, with Easy's rubber band. Online: a 2-kart grid from the seat. The live rival is ghostly, so the player's run is the same as alone.
- Online races always have `LIVE_LAPS` (3) laps.
- Schema 0005 adds `mode` (default `tt`) and `ai` to `scores`, plus an index on best lap.

## Costs

- A bot race takes about 4× the CPU of a time trial to verify (four karts, about 0.3 s). This is bounded by the same rate limit.
- The board now ranks every mode by best lap instead of by 3-lap total.
