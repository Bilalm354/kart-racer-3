# Handoff: Easy in live rooms + first-race drift tip

Paste this to a new session:

> Read AGENTS.md and docs/new-player-plan.md (tickets 6, 7, 8). Build Easy as a live room option: the picker sets it with the track (`course` message, `liveRoom.ts`, `liveProtocol.ts`), the lobby's next-race row shows it, every seat races at Easy speed, and rivals' replays are verified with `easy`. Older clients must refuse a room whose class they don't know. Also add a one-time "Hold DRIFT + steer" tip at the first hairpin of a player's first race (touch and keyboard wording, respects reduced motion, shown once). Unit tests for the room option and verification, e2e for a live room on Easy and the tip. Ship to main when lint, typecheck, tests, build and e2e pass.
