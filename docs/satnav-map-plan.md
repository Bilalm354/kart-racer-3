# Satnav map + symmetric HUD (decided, not built)

Branch `claude/gallant-hypatia-fmgeqv`. **One PR. Do not merge without the owner's approval.** Mockups: `docs/mockups/satnav-layouts.jpg` (layout A is the pick) and `docs/mockups/satnav-sticks.jpg` (stick options). Mockup scripts in `scripts/mockups/` (rough, scratch quality: `grab3.mjs` drives a `?test&bot` race on `npx vite --port 5199`, pauses at 14 s on Alpine Pass and injects HTML/CSS into the real HUD; `ctl.mjs` draws the control styles; `lib.mjs` the map SVGs).

## Decided

- **Keep the whole-track map** (`ui/trackMap.ts`, north up) and **add a satnav map**: heading up (turns with the kart), ~200 m across, kart in the lower third (~62% down), road drawn at real width, next tight corner red (same `tightCorners` / `nextCorner`), start line, rivals as dots, rivals off the map as coloured arrows on the rim. Round, frosted ink with a white rim.
- **Layout A "Twin maps"** (portrait phone, mirror-symmetric):
  - Row 1 unchanged: lap + time top left, mute / full screen / pause top right.
  - Row 2: whole map top left (~116 px square), satnav top right (~116 px circle), same height. Between them, centred: place (2nd/4), then speed + boost meter + BOOSTS diamonds, then the gap pills.
  - Bottom: stick bottom left and DRIFT bottom right, same size and height (~136 px). LOOK BACK above the stick (left thumb, owner OK'd), BOOST above DRIFT.
  - Buttons keep **today's style**, except the stick, which the owner dislikes.
- Settings: "Satnav" toggle next to "Track map", on by default.

## Open: ask the owner first

Which stick (see `satnav-sticks.jpg`): 1. Slider (left/right pill, yellow knob; steering only reads x, `Input.steerTo`), 2. Yellow knob on a dark base with yellow arrows, 3. Ink puck (dark knob, white rim, grip lines), 4. Steering wheel knob that turns as you steer. Multiple choice, as always.

## Build notes

- Satnav: new `ui/satnavMap.ts` (Host-free, like TrackMap), one SVG, path built once, per frame only a `<g>` transform (translate + rotate about the kart). Smooth the heading (lag a little) so drifts don't spin it. Clip to the circle; rim arrows for rivals outside. Fed from the same spot as `trackMap.update` in `game.ts` render.
- HUD moves in `src/style.css` portrait rules (`.hud-pos`, `.hud-gaps`, `.hud-bottom`, `#track-map`) + a new `#satnav` in `index.html`. Desktop and landscape: decide sensibly (e.g. satnav mirrors the whole map), screenshot them.
- Touch: `ui/touchLayout.ts` moves LOOK BACK to the left above the stick, stick and DRIFT mirrored; update `hudAreas` for both maps; `tests/touchLayout.test.ts` (9 phones both ways, no overlaps). Slider stick (if picked) changes `core/input.ts` stick throw and `Input.setStickSize`.
- Keep ≥ 44 px targets, axe scan, reduced motion (no satnav rotation smoothing tricks that animate when reduced? rotation is info, keep it). Hidden in practice like the track map.
- Update AGENTS.md (touch layout, track map bullets) and DESIGN.md (touch buttons).
- Checks: lint, typecheck, test, build, and the e2e smoke (touch + UI change) before pushing. Then the owner's end-of-work format: preview link, phone screenshot, 1-3 bullets, follow-ups.

## Handoff prompt

> Read AGENTS.md and docs/satnav-map-plan.md, check out branch claude/gallant-hypatia-fmgeqv, ask me the open stick question, then build it as one PR and don't merge without my approval.
