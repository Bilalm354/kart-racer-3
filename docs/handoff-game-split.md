# Handoff: split game.ts

Paste this to a new session:

> Read AGENTS.md and docs/game-split-plan.md, then split src/game.ts as that plan says: five extractions in order, one commit each, move code only (no behaviour change), each new module taking a small Host interface like ui/setupFlow.ts does. After every commit run lint, typecheck, test and build; at the end run `npm run e2e` and `FULL=1 npm run e2e`, confirm `npx tsx scripts/gen-track-rules.ts` makes no diff, update the AGENTS.md map of game.ts, then open a PR, squash-merge when CI is green and e2e passed locally, and give me the production link.

State when handed off: PR #44 (dead exports, DESIGN.md, more tests) merged; game.ts is ~2,250 lines.
