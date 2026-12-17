# Handoff: shorter daily tracks with no long straights

Start a new session with: "Read docs/daily-v3-handoff.md and build it."

## Ask (owner, 17 Dec 2026)

- The daily **stays 1 lap** (owner asked for 3, then changed back). Quick race's Daily row stays 3 laps vs CPU.
- Daily tracks are **shorter** than now (now 1450-1950 m, ~38-48 s a lap).
- **No very long straights.** Today the generated straights are 12-45 m, but the two solved closing straights (start straight + the one most across it, `track/daily.ts` ~line 200-225) can come out long.

## Rules to keep (AGENTS.md, Daily track)

- **Never change the generator's output for past dates** (a test freezes three). Add a versioned path: e.g. `DAILY_V3_FROM = '2026-12-18'` (the first day not yet played when this ships; don't change a day that already has times). Dates before it keep the current generator.
- Suggested numbers to tune with `npx tsx scripts/daily-lab.ts [days] [--sim]`: length ~850-1150 m (like the fixed tracks), 5-7 corners, every straight (solved ones included) capped at ~60 m, reject a layout otherwise. Keep `dailyProblem` checks (hairpins, clearance, autopilot lap, drift pays ≥1%).
- Update AGENTS.md (Daily track section) and the plans list.
