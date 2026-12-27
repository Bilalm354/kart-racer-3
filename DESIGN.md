# DESIGN.md

How Kart Racer 3 looks and feels. The owner loves the current design: **match it, don't reinvent it.** New screens and controls reuse what's here. Tokens live in `:root` in `src/style.css`; the CSS is the source of truth, this file is the why.

## Feel

- **Playful, chunky, toy-like.** Bright sky, sun-yellow, deep navy ink. Heavy rounded type, italic for anything shouted (logo, headings, mode names, place).
- **Calm menus over a busy world.** The 3D scene (an attract race) is always behind. Menus sit in one panel, never scattered over the scene. The title has seven mode cards (Daily full width, then best first two by two: Climb, Quick race, Rampage, Play online, Time Trial, School with your star count) and nothing else.
- **One choice per screen.** One decision each, the primary button at the bottom.
- **One panel size.** Every centred panel (setup, results, pause, settings, how to play, challenge, online, Garage) is setup's size: `width: min(480px, 100%)`, `min-height: min(720px, 100dvh - 32px)`, buttons pinned at the bottom, so they're always in the same thumb spot. Only short landscape screens (phones on their side, `max-height: 500px`) get wider two-column layouts (kart beside its controls, all four tracks in one row, Settings in two columns), sized to fit an iPhone 13 on its side without scrolling (e2e checks it).
- **Buttons stack vertically.** Never side by side in a centred panel, except on a phone on its side: one full-width column, the yellow primary on top (CSS `order`), Back / Menu below (landscape phones: one row, Back left, the yellow one right), small extras (Garage, Change name) as a link under the stack. Setup's last step has the Garage as a kart icon in the panel's top-right corner instead: the kart is never a step on the way to a race. Name and code forms stack too (field above its button).
- **Made for a phone first.** It has to impress someone opening the link on a phone, held upright.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--ink` | `#1f2a44` | text on light, hard text shadows, dark fills |
| `--ink-2` | `#33405f` | secondary text |
| `--sun` | `#ffd23f` | primary actions, selected state, logo, touch buttons |
| `--paper` | `#fffaf0` | modal panels |
| `--blue` | `#46b4ff` | focus ring only |
| `--red` / `--orange` / `--purple` | `#ff4d4d` / `#ffa02e` / `#d36bff` | drift levels, x2 (pink) / x3 (purple) boost, alerts |
| page background | `#5fb4ff` | sky, shown before the scene draws |
| `--font` | Nunito, then system rounded fonts | everything; weights 700 to 900 only |

Translucent ink (`rgba(31, 42, 68, 0.35 to 0.55)`) is the backing for anything over the scene: chips, icon buttons, the title panel, HUD bits.

## Components

- **Buttons (`.btn`)**: full width in a panel's stack (see Feel), white, radius 16, weight 900, a solid offset shadow (`0 5px 0 #c9cfdb`) so they look pressable. Hover lifts 2 px, active presses down 4 px and drops the shadow. **Primary** is `--sun` with a `#d69e00` shadow; one primary per screen.
- **Mode cards**: big white cards (only Daily is coloured, yellow), italic name plus one plain line saying what it is, and a small picture top right (left out on the narrowest phones). No other coloured cards: the owner dropped Rampage's orange.
- **Stars (`.star`)**: the Driving school's only currency: sun yellow with an ink rim, pale grey until earned, the same on a picked (yellow) card, where they sit on a white pill. Small on a drill's card, big on its result.
- **Chips (`.chip`)**: pill, translucent ink with a white border; selected = sun fill with ink text and a filled dot.
- **Icon buttons**: 44 px square, radius 14, translucent ink, white stroked SVG (2.6 px, round caps).
- **Panels (`.panel`)**: paper, ink text, radius 24, centered, italic 2 rem heading. Modals blur what's behind (`.modal`).
- **Title panel (`.title-main`)**: frosted ink, radius 24, a faint white border; blur only on `pointer: fine` (it costs too much on phones).
- **Text over the scene**: white with a hard ink drop (`text-shadow: 0 2px 0 var(--ink)`, 3 px for big numbers), never a soft glow.
- **Touch buttons**: round, sun yellow, see-through (~66% fill, a light white rim, solid labels; the x2 / x3 BOOST colours stay solid), ≥ 88 px (104 px on bigger phones), labels in caps. Nothing tappable under 44 px. Upright: DRIFT in the bottom-right corner with BOOST over it; the stick, DRIFT's size, on the left with a small LOOK BACK straight under it, bottoms level with DRIFT's.
- **Steering stick**: a dark ink base with a white rim and yellow ‹ › arrows (it only steers sideways), a chunky sun-yellow knob with DRIFT's `#d69e00` shadow.
- **Track map**: the whole track, bare (no box), road white with an ink edge, next tight corner red, you a yellow arrow. Always top left; time differences (gaps, splits) always top right.
- **Results**: the buttons are pinned at the bottom, never scrolled away, with an ink "More ▾" pill over them while there's more to read. One yellow button: the way on. The score or time comes first, then (unnamed players only) the name box in pale sun, then the table, then the board.
- **NEW ENTRY! (`#name-entry`)**: the one small panel: an arcade-style name card popping over the first results that go on a board, set high to clear a phone's keyboard. Once ever, always with a Skip.
- **Speedometer (`.speed`, `#hud-speed`)**: big italic weight-900 number with a small upright "km/h". **The owner loves it: don't change its styling (font, size, weight, italic, shadow, colour, unit) without asking first.**
- **Badges/tags**: small pills; the "Start here" tag bobs.

## Locked looks

The owner loves these as they are. **Don't change how they look without asking first**; tests fail if you do:

- Speedometer number: `tests/speedometer.test.ts`.
- Countdown + GO, DOUBLE / TRIPLE BOOST! callouts with the pink / purple flames, vignette and button, the TAP! / AGAIN! bubble, drift sparks + tyre lines + boost flames on the kart (`render/raceEffects.ts`), the title screen (logo, tagline, mode cards, corner) and the track cards (`miniMap`): `tests/lockedLooks.test.ts`.

Once the owner agrees to a change, update the expected values (`npx vitest run tests/lockedLooks.test.ts -u` for the snapshots) in the same commit.

## 3D

- Low-poly, made of primitives in code, no textures or model files. Scenery is `flatShading`; colours come from each track's `palette` (sky, ground, light) in `track/tracks.ts`.
- Karts: chunky, saturated body + trim pairs (`KART_COLORS`), F1-style helmet. Rivals and ghosts stay plain so the player's kart stands out. Ghosts are see-through: white = yours, gold = a board ghost, or the Driving school's example.
- Boost colours carry meaning: normal flame, x2 pink, x3 purple, across flame, exhaust, vignette and the button.

## Words

- Short, plain, friendly, second person: "Got a code?", "Start here". One line per explanation.
- **Share is a dare.** Every share button just says **Share**; the message it sends dares a friend and carries the link: "I did today's Kart Racer track in 0:28.900 (#1). Think you can beat it? 🏁". Name who you passed when you did ("I just beat Ada on ..."), and when someone passes you, the title alert offers Race back and Share.
- Numbers are tabular (`font-variant-numeric: tabular-nums` in the HUD) so times don't jitter.
- No jargon on screen (no "ruleset", "replay", "seat"). Computer rivals are "CPU", never "AI" or "bots".

## Motion

- Quick and bouncy: presses 80 ms, cards 120 ms, pops and callouts under a second.
- A Rampage takedown pays out where it happened: scrap in the wreck's colours and a "+N" (yellow, then the chain's pink / purple) that rises over the hit and flies into POINTS, which counts up as it lands. Under a second, one number per burst.
- Rampage urgency: only under 10 s left and in overtime, a red pulse round the screen edge (1 s, 0.6 s in overtime; steady with reduced motion), a red clock in tenths and ticks. The clock is a big pill top centre with a bar that drains: ink, red when low, green while a takedown pays in. Time won is a green "+2 SEC" pill that pops over the callout and flies up to it. Green means time, yellow means points. Medals are a flat coin (bronze, silver, sun yellow) with an ink rim.
- Climb: on the last lap outside the top 3, a red "Top 3 goes through! Catch Moss" pill (words, never colour alone). Between races a normal panel: how you did, the ladder (cleared races pale with your place, the next one yellow, later ones outlined, your best marked) and the yellow way on.
- A drift chain shows only in the exhaust: flames grow by a third per link, in their usual colours (pink and purple stay the boost combos'). No words.
- Race callouts (GO!, LAP 2, DOUBLE / TRIPLE BOOST!) are sized by the smaller of screen width and height and always stay on one line, so a phone on its side never loses the road under them.
- Everything decorative turns off under `body.reduce-motion` (and the camera's `reduceMotion`). A pulsing state gets a static outline instead.

## Accessibility

- Focus ring: 3 px `--blue`, offset 3 px, on every control.
- Modals and radio groups as described in AGENTS.md; every screen passes the axe scan in e2e.
- Respect safe areas (`--safe-*`) on every edge-anchored element.

## Checking a change

Run the e2e smoke test (AGENTS.md) and look at the screenshots it saves for the screens you touched, on desktop and both phone sizes.
