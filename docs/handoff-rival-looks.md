# Handoff: live rivals show livery, number and name plate

Paste this to a new session:

> Read AGENTS.md and docs/kart-looks-plan.md. In live races and practice, rivals should see your livery, number and name plate, not only your colour. Carry the `KartLook` fields and plate name in `hello` and `look` (`liveProtocol.ts`, `PublicSlot`; validate server-side like `MAX_COLOR`; older games send none and ignore extra fields) and build the rival's kart with them (`liveRace.ts`, `render/kartModel.ts`). Looks only: no sim, ruleset or replay change. Unit tests for the protocol, an e2e check that the phone sees the desktop's livery and number. Ship to main when lint, typecheck, tests, build and e2e pass.
