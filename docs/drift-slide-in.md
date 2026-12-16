# Drift slide-in (added 16 Dec 2026)

## What it is

When a drift starts, the kart does not turn straight away. For a short moment the nose swings out sideways (about 12° of real slide, ~20° as drawn) while the kart keeps skidding in the direction it was already going. Then the drift "catches" and the kart starts arcing round the drift circle as before.

- Slide length: 0.1 s at drift speed, up to 0.3 s at top speed.
- Steering harder into the drift catches it sooner.
- Everything after the catch (drift circle, charge, mini-boost, scrub) is unchanged.

Why: the owner wanted drift starts to feel more natural, like the tyres break loose and then bite, instead of the turn snapping on the moment DRIFT is pressed.

## If asked to remove it ("remove the drift slide-in", "drifts should turn straight away again")

It's all in `src/sim/kartPhysics.ts`:

1. Delete `driftSlide` from `KartState` and `createKartState`, and the two lines that set it at drift start and drift end.
2. Delete the `driftSlide*` entries in `TUNING` and the `driftSlideTime` function.
3. In the yaw section, remove the `sliding` branch (so a drift goes straight to the drift-circle yaw rate), and set grip back to `s.driftDir !== 0 ? T.driftGrip : T.grip`.
4. Remove the two slide-in tests in `tests/kartPhysics.test.ts` and the slide-in sentences in `AGENTS.md`.
5. Run `npx tsx scripts/gen-track-rules.ts` (boards reset again), then lint, typecheck, test, build.

Or revert the merge commit of the PR titled "Drift slide-in" (search `git log --grep "Drift slide-in"`), then regenerate the track rules.

To tune it instead of removing it: `driftSlideSlow`, `driftSlideFast` (durations), `driftSlideAngle` (how far the nose swings, rad), `driftSlideGrip` (lower = straighter skid), `driftSlideSteerCatch` (how much steering in speeds the catch).
