# Satnav track map (proposal, not built)

Owner ask: the in-race track map (`ui/trackMap.ts`) follows the kart like a satnav and is zoomed in, instead of the whole track north up. Branch `claude/gallant-hypatia-fmgeqv`. Do not merge without the owner's approval.

Mockups (same moment on Alpine Pass, iPhone 13 upright, red = next tight corner):
- A. Today: whole track, north up.
- B. Satnav round: heading up (the map turns with you), ~200 m across, you in the lower third of a circle, rivals off the map as arrows on the rim.
- C. Satnav tilted: heading up, tipped back with CSS perspective, ~260 m, sees further ahead.
- D. Follow, north up: centred on you, zoomed in, the map never turns.

Build notes (once a variant is picked):
- Same SVG, one `<g>` transform per frame (translate + rotate around the kart), so no per-frame path rebuilds. Road drawn at real width.
- Next tight corner stays red; start line drawn; rivals as dots, or rim arrows when off the map.
- Smooth the rotation (heading lags a little) so drifting doesn't spin the map.
- Keep Settings "Track map" on/off. Optional: a setting for Satnav / Whole track.
- e2e: map still clear of the touch buttons on every phone size (`touchLayout` HUD areas unchanged if size stays).
