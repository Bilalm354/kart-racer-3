# Handoff: daily board map + new daily themes

**Status: both built** (17 Dec 2026).

Start a new session with: "Read docs/daily-extras-handoff.md and build what's left."

## Ask (owner, 17 Dec 2026)

1. **Track outline on the daily board screen** (setup board step, `#daily-extras`): today's (or the picked day's) map, so you see the corners before racing. One PR.
2. **New themes for dailies** (ticket 4 of `docs/daily-track-plan.md`): Beach coast, Volcano, Autumn forest. One PR, after 1.

## Rules

- Theme and palette are look-only (`sim/ruleset.ts` drops them), so boards don't move. But the frozen test hashes the whole def: **never change past days' theme**. New themes only from `DAILY_V3_FROM` (18 Dec 2026, not yet raced), picked from a separate hash of the date (`theme:<date>`) so the layout RNG is untouched.
- Each theme: `render/<theme>Scenery.ts` (instanced, phone-light, like `canyonScenery.ts`), a palette (sky, horizon, grass, road, lights), a song in `audio/music.ts`. Fixed tracks keep theirs.
- Update AGENTS.md (Daily track, tracks' theme list) in the same PR.
