# New player plan (Dec 2026)

Problem: people who don't play kart racers hit walls, lose even on Easy and never drift. Difficulty today only changes the rivals; the player's kart handles the same on every level.

Owner's decisions (grilled Dec 2026):

- **No visible "assists".** Help is built into Easy, never labelled.
- **Easy = slower race + gentle bots.** On Easy every kart, the player's too, runs at a lower speed class (start ~20% slower; tune until a non-drifter makes every corner on every track). Medium and Hard are unchanged.
- **Easy also, silently:** a light steering nudge away from walls before tight corners, and softer walls (a glancing hit costs little speed; put back on the road if stuck). The player still steers.
- **Auto-drift toggle** on the setup screen's kart step, off by default, never suggested. Drifts for you in tight corners; gives **no drift boost** (manual drifts still do).
- **Teach drifting** in the first race: a prompt at the first hairpin ("Hold DRIFT + steer"), and the spark shows when the boost is ready.
- **Online:** live rooms get the Easy speed class as a room option (picked with the track, everyone in the room races it). Auto-drift is per player and works online.
- **Boards:** laps with auto-drift or Easy speed are tagged and never on the Time Trial board. Time Trial keeps one speed.

## No BRAKE on phones (built, Dec 2026)

Owner's idea: drop BRAKE so phones have fewer buttons; drifts take the hairpins (a full-lock drift already holds a 16 m hairpin with no brake). Picked: BRAKE hidden by default, a Settings switch (Touch controls, "Brake button") brings it back; keyboard ↓ unchanged. Holding DRIFT while nearly stopped (under 3 m/s, not drifting) reverses, in the sim, so it is in replays (this reset the Time Trial boards once).

## Tickets

Owner, 2026-12-16: **build 6 (Easy online) and 7 (drift tip), drop 4 (auto-drift) and 5 (board tags).** Handoff: `docs/handoff-online-easy.md`.

Built: 1 to 3 (Dec 2026). Easy speed is an `easy` option on `RaceSim` (`sim/easy.ts`), set for Quick Race / Grand Prix on Easy and in their replays; its rules are in the bot-race (`ai`) fingerprint, so Time Trial boards were not reset. 80% speed: a clean non-drifter makes every corner with no barrier hit (tested); a laggy on/off steerer still clips a few, and the nudge + soft barriers cut those by ~90%. A stronger Easy rubber band was tried and dropped: the bots bunched round the player and bumped them.

1. **Speed class in the sim.** `RaceSim` option `speedClass: 'easy' | 'normal'`, scaling `maxSpeed` / `accel` (and boost caps) for every kart. Part of the ruleset (Easy gets its own fingerprint), replay header and `verifyOptionsFor` (bot rows with `difficulty: 'easy'` re-run at Easy speed). Regenerate `trackRules.ts`.
2. **Tune Easy.** New test: a non-drifting `driveLike` driver finishes every track at Easy speed without touching a wall and beats Easy rivals. Use `sim-lab.ts` / `race-lab.ts` to find the factor.
3. **Easy wall help.** Steering nudge (deterministic, from `racingLine.ts` curvature ahead) and softer wall response in `core/physics.ts`, both only under Easy speed. Test: hits cost less speed than Normal; nudge never overrides a full opposite steer.
4. ~~**Auto-drift.**~~ (dropped) `Settings.autoDrift`, toggle on `#setup-kart` and in Settings. Sim side: a per-racer flag that starts/holds a drift when the path ahead is tighter than grip can take, with charge never paying out a boost. Flag recorded in the replay so the server re-runs it. Test: an auto-drift lap is faster than a no-drift lap but slower than a good manual one.
5. ~~**Board tags.**~~ (dropped) POST carries `easy` / `autoDrift`; Best laps shows a tag; Time Trial rejects both.
6. **Online.** `course` / `create` carry the speed class (`liveProtocol.ts`, `liveRoom.ts`), lobby row shows it, `verifyReplay` uses it. Older clients: refuse a room whose class they don't know.
7. **First-race drift prompt.** Once per player (`Settings.played`-style flag), at the first hairpin.
8. **e2e:** a live room on Easy, the drift tip shows once.

Order: 1 → 2 → 3 shipped together; 6 + 7 + 8 shipped together (Dec 2026): the class rides on the room's ruleset (`r_easy`) so older games ask for a reload; the tip is `ui/driftTip.ts`.
