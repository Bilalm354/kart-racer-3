# Garage and online lobby plan

Agreed with the owner on 2026-12-16. Looks only: nothing in the Garage touches the sim, the ruleset or replays.

## Phase 1: Garage (built)

- One saved kart look (colour, livery, number) edited from four places: the Garage, the setup screen's kart step (kept), the live lobby and the results screen. Edit anywhere, it shows everywhere.
- The Garage reuses the setup kart step's turning preview and controls: one editor (`#kart-editor`, `ui/garage.ts`) that moves between the setup step and the `#garage` dialog, so there is one set of controls and one WebGL context.
- Optional name plate on the back of the kart (off by default, "Name plate" toggle in the editor): your board name on a yellow number-plate style board under the exhausts, so the kart behind can read it.
- Entry points: a kart icon in the title's top-right corner (beside settings and mute, drawn in your kart's colour), a Garage button in the live lobby, a Garage link on the results screen.

## Phase 2: online screens

- Done so far (2026-12-16): emotes removed; the lobby shows one row for the next race, tap it for a separate track screen (Single race / Grand Prix, track cards). The rotating picker below is not built yet.

- Live home stays: name, Create, Join. Create goes straight to the lobby (code, invite, players, ready).
- Track pick moves to its own screen. The picker rotates by seat: race 1 the creator, race 2 seat 2, and so on (skipping empty seats). The lobby shows "Your pick!" with a big Pick track button to the picker and "Ada is picking the track" to everyone else. Nobody can ready until a track is picked.
- The picker's screen: Single race / Grand Prix, then the 4 track cards. During a live GP the order is fixed: no pick until it ends.
- When everyone is ready, a 5 s "Race starting" banner, then everyone is pulled to the grid from wherever they are (lobby, Garage, practice).
- Kart colour changes in the Garage reach the room (a look message), so rivals see the new colour.

## Phase 3: practice while waiting

- From the lobby (and between races) a player can drive free laps while they wait. Map choice: a small "Paddock" (about 300 m rounded rectangle, 2 straights, 4 tight corners, boost boxes on, no timing) or any of the 4 tracks.
- The Paddock is not in `TRACKS`: no boards, no ruleset, not subject to the race-track tests (it has no hairpin pair or long straight by design).
- Players practising on the same map see each other (ghostly, no contact), reusing pose frames.
- A compact lobby panel stays on screen while practising: code, players, ready state, a Ready button.

## Phase 4: spectate after finishing

- When you finish a live race before others, the camera follows a kart still racing; tap or ←/→ switches between karts still on track. The results panel shrinks to a corner until everyone is home.

## Not doing

- Stat tuning (speed / grip trade-offs): it would need boards per setup.
- Cosmetic parts beyond colour, livery and number for now.
