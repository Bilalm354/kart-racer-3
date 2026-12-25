# Paddock playground plan (removed)

**Removed on request, 25 Dec 2026** (`docs/remove-paddock-plan.md`). The rest is history.

The online lobby's Paddock was a 300 m rounded rectangle with four 16 m corners: cramped and mostly braking. It becomes a big, relaxed playground to wait, practise, drift and explore. Decided with the owner (Dec 2026):

- **Shape:** open playground, ~250 x 180 m. A wide ring road (barrier on the outside only) around an open tarmac plaza you can drive anywhere on.
- **Look and sound:** sunset palette, its own chill music loop.
- **Fun:** a drift score meter (long drifts and chains build a combo); a donut pad (full 360 drift spins count DONUT x3); a coloured skid-art pad where tyre marks stay for good in rainbow colours; kicker ramps (visual jumps: the sim is flat, the hop is looks only); a pond with a ramp either side: clear it at boost speed for SENT IT, fall short and splash in; 10 bowling pins (STRIKE!); a giant loop you can't ride yet ("Loops are coming in Kart Racer 4").
- **Mini games**, started by driving through a glowing gate, no menus: cone slalom (time, +1 s per cone hit or passed on the wrong side), drift zone (longest single drift inside the zone), parking (stop in the box from speed: gold / silver / bronze). Bests kept on this device only and shown on signs.
- **Access:** the live lobby's Practice (as before, friends still shown) plus a "Free drive" button in Settings for anyone. The title keeps its four cards.

## Build

1. `track/paddock.ts`: new layout, `openInfield` (outer barrier only), extra walls (planters, the loop's closed gate), `PADDOCK_SPOTS` (where everything is), `paddockSurface` (pond is slow unless airborne).
2. `paddock/games.ts`: pure logic for every game and the jump/donut/drift meter, unit tested (`tests/paddockGames.test.ts`).
3. `render/paddockScenery.ts`: plaza, paint, pond, ramps, cones, pins, gates, loop, signs, skid-art canvas.
4. `paddock/paddockGlue.ts` (`PaddockGlue`, a Host interface): runs the games each step, callouts, sounds, HUD line, jump height for the kart model.
5. `RaceSimOptions.surfaceAt`, practice without a room (Free drive), wrong-way off on the Paddock, music theme `paddock`.
