# Handoff: more exciting Rampage takedowns

Prototype on branch `claude/exciting-mccarthy-i2esm8`, not merged. Four looks, picked with `?tdfx=` (render only, no sim or ruleset change), all in `src/rampage/takedownFx.ts` + `.tdfx-*` in `style.css`:

1. `boom`: fireball, ground shockwave ring, orange light flash, the four wheels fly off, the wreck burns.
2. `punch`: white flash + chain-coloured speed lines, the camera zooms in and springs back (`ChaseCamera.fovPunch`), the callout slams in.
3. `pip`: a "TAKEDOWN CAM" window orbits the flying wreck for 1.8 s (second render with scissor).
4. `pop`: the kart bursts into scrap in its own colours, a +1/+2/+3 rises and flies into POINTS, which flares.

Videos: `node scripts/tdfx-film.mjs <style|now> 21 6.5 scripts/out/tdfx` against `npx vite preview --port 4173` (the ?bot run takes down karts at 21.8, 21.9, 22.6, 26.4 s).

Next: once the owner picks (or mixes) looks, build it properly into `RampageGlue` (pooled meshes, reduced motion, a test), drop the `?tdfx` flag and the other looks, and update DESIGN.md / AGENTS.md.
