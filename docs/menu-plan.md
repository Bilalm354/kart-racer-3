# Menu, Time Trial and online plan

Goal: a first-time visitor knows what to play the moment the game opens. Decisions from the owner's grilling (Dec 2026); items marked *(assumed)* were left to Claude.

## Phase 1: menu restructure

- Title: logo, tagline and three big cards, each with one line saying what it is:
  - **Quick Race** (renamed from "Race bots"): vs 3 AI karts, single race or Grand Prix.
  - **Play a friend online**: opens the live dialog as today.
  - **Time Trial**: beat the clock and other players' ghosts.
- Top-right corner: settings gear and mute, side by side. "Modes & options" view is gone.
- Tapping Quick Race or Time Trial opens one **setup screen** (`#setup`):
  - Quick Race: Single race / Grand Prix, track picker with Random (hidden for GP), difficulty, kart colour, GO.
  - Time Trial: Single track / All tracks, track picker, kart colour, PB, that track's top 10 inline, GO.
  - Remembers last choices, so a returning player just taps GO.
- Settings (gear) holds everything else: sound, touch steering, ghost, quality, reduce motion, full screen, install, How to play.
- Challenge button removed from the title. Challenges are offered on Time Trial results ("Challenge a friend", highlighted on a PB) `?c=` links still work. The online dialog's Challenges section was removed later (too much text); the dialog has no menu entry now.
- First-run guide: on a first visit the Quick Race card carries a "Start here" badge, Easy is the default.

## Phase 2: Time Trial leaderboard ghosts

- The setup screen's board has a **Race ghost** button on each row. Ghosts are rebuilt from the stored replay (every board time has one): `GET /api/scores?ghost=<id>` re-simulates it server side and returns a 20 Hz ghost lap of its best lap.
- By default you race the **next rung**: the time just above your PB (or the 10th place time if you have none), plus your own PB ghost. Picking a row swaps the rung ghost for that one.
- Ghosts carry a name tag.

## Phase 3: Time Trial "All tracks"

- Back-to-back on every track in `TRACKS` order, 3 laps each, timer paused between tracks.
- Total goes on its own "All tracks" board (local first; the server board files it under a combined ruleset of all tracks).
- Each track's run also updates that track's PB and ghost and can be submitted to that track's board.

## Phase 4: online extras (done)

- **Finish alert** *(assumed: live gap)*: when a rival finishes, a banner "Sam finished! +2.4 s" then the gap counts until you finish.
- **Saved ghosts** *(assumed: local ghost library)*: a friend's best lap from a live race is kept on your device ("Sam, Alpine 1:02.3", newest 5 per track) and can be picked as a ghost in Time Trial.
- ~~**Emoji reactions**~~ (built, then removed on 2026-12-16: they cluttered the lobby): 6 quick emotes, no mid-race button so thumbs stay on the controls; they pop up at the top of every screen in the room with the sender's name.
- **Head-to-head stats**: "You 5 - 3 Sam" in the lobby, kept per friend name on each device.
- **Up to 4 players** per room: grid, protocol and room reducer to N seats. Done (with the track picked only in the room: Single race / Grand Prix toggle there, home is just name + Create / Join).

## Phase 5: daily track *(assumed: track + twist)*

- One track per day (UTC) plus a twist from a fixed list that the sim already supports without a new ruleset: 1 lap sprint, 5 laps, no boost boxes. Own daily board, seeded by date. Reverse direction is out for now (needs its own racing line and rules per track).

## Setup steps (Dec 2026 grilling)

The one setup screen was too busy on a phone. Now one choice per step, all steps the same size:
1. **Kart**: a slowly turning preview kart in the picked colour, the colour swatches, Next.
2. **Track**: difficulty (Quick Race, set before the tap that starts), 2x2 grid of big track cards, then Grand Prix (Time Trial: All tracks), then Random track. One tap goes on: Quick Race starts.
3. **Board** (Time Trial only): that track's board with the Time Trial / Best laps tabs, ghost pick, GO.

No leaderboard on any Quick Race screen. Title screen unchanged.
