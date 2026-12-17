# Satnav map + touch control styles (proposal, not built)

Branch `claude/gallant-hypatia-fmgeqv`. Do not merge without the owner's approval.

Owner ask (round 2): keep the whole-track map (`ui/trackMap.ts`) and add a satnav map somewhere else: it turns with the kart (heading up) and is zoomed in. Also mock up nicer touch controls (stick, BOOST, LOOK BACK, DRIFT).

Assumed until the owner says otherwise: round satnav, ~200 m across, you in the lower third, next tight corner red, rivals off the map shown as coloured arrows on the rim.

Placement mockups (iPhone 13 upright, Alpine Pass):
- P1. Satnav top right: small circle under the place and gaps; whole map stays top left.
- P2. Swap sizes: satnav big top left, whole map small top right.
- P3. Satnav is the speedo: satnav top centre with the speed in a pill at its bottom; whole map smaller top left.

Control style mockups (same positions unless noted):
- K0. Today.
- K1. Frosted glass: every button dark glass with a coloured ring and an icon (DRIFT yellow, BOOST pink, LOOK BACK white).
- K2. Chunky toy: solid buttons with a pressable bottom edge like the menu `.btn`; ink stick base, yellow knob.
- K3. Slider + compact: the stick only steers left/right (`Input.steerTo` reads x only), so a horizontal slider; smaller buttons in an arc.

Round 3 (owner: none looked symmetrical; wants more control styles and placements, with recommendations):
- Layouts, all mirror-symmetric: A. Twin maps (whole map left, satnav right, place + speed centre); B. Dashboard (satnav bottom centre between the thumbs with speed inside, whole map top centre, gaps left / place right; recommended); C. Centre column (satnav top centre with speed, whole map bottom centre).
- In all three: stick bottom left and DRIFT bottom right at the same size and height, LOOK BACK above the stick, BOOST above DRIFT.
- Styles on layout B: 1. Sticker, 2. Arcade rings, 3. Light glass, 4. Controller pads (each side's buttons on a dark capsule, flat colours: LOOK BACK blue, BOOST pink, DRIFT yellow; recommended).
- Defaults agreed: ~200 m zoom, rivals as rim arrows, Satnav toggle in Settings.
- Open question: LOOK BACK moves to the left thumb in every symmetric layout.

Build notes (once picked):
- Satnav: a second SVG; one `<g>` transform per frame (translate + rotate about the kart), path built once. Smooth the heading so a drift doesn't spin it.
- Add its spot to `hudAreas` in `ui/touchLayout.ts` so buttons avoid it; touchLayout test on 9 phones both ways.
- Settings: "Satnav" toggle next to "Track map".
- Controls: CSS only in `src/style.css` + icons in `index.html`; K3 also needs the slider in `core/input.ts` and touchLayout. Keep ≥ 44 px targets, axe scan, reduced motion.
- e2e smoke before pushing (touch + UI change).
