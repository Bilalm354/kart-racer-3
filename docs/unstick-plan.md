# Stuck on a wall

A new player on a phone nosed into a barrier and didn't know how to reverse (it was "hold DRIFT while stopped", and BRAKE was hidden by default).

Picked by the owner (17 Dec 2026), all built:
1. **Stuck hint**: stopped 1.2 s mid-race shows "Hold BRAKE to reverse" with BRAKE pulsing, every time (`ui/stuckTip.ts`).
2. **Auto-unstick**: stopped 4 s mid-race, the sim puts the kart on the centre of the road facing forward (`UNSTICK`, `RaceSim.checkStuck`). In the sim and the ruleset, so this reset the boards once. Not in the Paddock.
3. **BRAKE on by default**, for existing players too (once, `Settings.brakeOn`). Holding it while stopped reverses (it always did).

Dropped: a wall glance retune (head-on hits turning you along the wall), a separate REVERSE button.
