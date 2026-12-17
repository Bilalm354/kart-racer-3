# Stuck on a wall

A new player on a phone nosed into a barrier and didn't know how to reverse (it was "hold DRIFT while stopped", and BRAKE was hidden by default).

Picked by the owner (17 Dec 2026), all built:
1. **Wall glance**: nosing into a barrier turns the kart along it, the way the track runs (`GLANCE`, `RaceSim.glance`). In the sim and the ruleset.
2. **Stuck hint**: stopped 1.2 s mid-race shows "Hold BRAKE to reverse" high over the kart, every time (`ui/stuckTip.ts`).
3. **BRAKE pops up when stuck**, pulsing, in LOOK BACK's place (an always-on BRAKE landed mid-screen with the bigger buttons of #75). Settings "Brake button" still shows it all the time. Holding it while stopped reverses.
4. **Auto-unstick**: stopped 3 s mid-race, the sim puts the kart on the centre of the road facing forward, with "Back on track" and a short blink (`UNSTICK`, `RaceSim.checkStuck`). In the ruleset, so the boards reset once.

None of it runs in the Paddock (the parking game needs stopping). Dropped: BRAKE on by default, a separate REVERSE button.
