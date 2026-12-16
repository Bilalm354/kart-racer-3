# Handoff: phase 5, daily track (outdated: being redesigned, see docs/menu-plan.md)

Paste this to a new session:

> Read AGENTS.md and docs/menu-plan.md (phase 5). Build the daily track: one track per UTC day plus a twist (1-lap sprint, 5 laps, or no boost boxes), seeded by date so every player gets the same. Entry point: a "Daily" card or chip in the Time Trial setup (keep the title calm, three cards). Own board per day: trackId `daily-YYYY-MM-DD`, verified server-side like Time Trial (`src/shared/scoresApi.ts`, `verifyReplay`); the server must derive track and twist from the date itself, never trust the client. "No boost boxes" needs a sim option the replay verifier also applies, and it must be part of what the daily ruleset fingerprints. Day's PB in localStorage; the day's best lap does not touch the normal track PB. Add unit tests (date -> track/twist is stable, server rejects wrong laps/twist) and an e2e check (`ONLY=gp` flow). Squash-merge to main when lint, typecheck, tests, build and e2e pass, then give me the live link.

State when handed off: phases 1 to 4 merged and deployed (PRs #16, #17, #18, #22, #23).
