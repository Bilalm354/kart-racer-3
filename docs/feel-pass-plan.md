# Feel pass (Dec 2026)

Owner's asks, with the option picked for each. Done in one PR.

1. **Calmer title.** Race, mute, track picker, PB up front. Difficulty, Time Trial, Challenge, leaderboard, how to play, kart colour and chips behind "Modes & options" (`#title-more`).
2. **Auto-accelerate:** phones only, as before (desktop keeps Up).
3. **Joystick higher:** rests in the lower third (`--stick-y`, centre at 66% of the height); arrow buttons follow.
4. **Rocket start on BOOST:** Shift / D or the BOOST button on GO. BOOST pulses through the countdown as the hint.
5. **Wider drift (~10%):** drift circle 14/30/75 m → 15.4/33/82.5 m (in/neutral/out). First tried +20% (needed faster charging to keep drifting worth it); the owner asked for 10%, which keeps the original charge times.
6. **Grab every box you touch** (cap 3 stays). Respawn 3 s → 1.5 s so the pack still finds boxes. Hard rivals' speeds lowered a touch so an expert still finishes within 2%.
7. **Boost combos:** taps within 0.4 s chain x1 → x2 → x3 (strength 1 / 1.2 / 1.4 of boost top speed, `maxStack` 2.4 → 3.4 s). Button reads BOOST → X2 → X3 and pulses while another tap would chain; x2 pink, x3 purple on the button, flame, exhaust and vignette.

Sim changes reset the Time Trial boards (ruleset fingerprint regenerated).
8. **Boost prompts** (follow-up): TAP! / SHIFT! bubble on the BOOST button after ~3 s holding a boost, AGAIN! during a combo window; toasts on pickup ("Boost ready!", once per race "2 boosts! Tap twice fast for X2", "3 boosts! ... X3"); DOUBLE / TRIPLE BOOST! callouts.
