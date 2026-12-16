# Daily as the main attraction

Grilled with the owner on 2026-12-16. The daily track plus sharing becomes the
front door of the site: the owner will share it with friends.

Run these as one PR each, merged before the next starts, in this order.

## 1. Rival alert (branch `claude/daily-rivals-*`, in progress)

- Title screen card when someone beats your posted time on today's daily:
  "Ada beat your 0:28.900 on today's daily. You're #4 now." Race back (opens
  the day's board, whose ghost rung is the time just above yours), Share
  ("Ada just beat my 0:28.900 on today's Kart Racer track. Think you can beat
  us both?"), dismiss. Buttons stacked vertically. `ui/rivalAlert.ts`,
  pure logic `ui/dailyRivals.ts`.
- The winner is pushed to share back: after a daily post that passed people,
  "You passed Ada! Share it with them." and Share turns yellow; the message
  reads "I just beat Ada on today's Kart Racer track: 0:28.4 (#3) ...".

## 2. Vertical buttons everywhere (owner rule)

"Never have side by side buttons on the center screens." Every centered panel
(setup steps, pause, settings, live home/lobby/track, challenge dialog, how to
play, garage) stacks its buttons in one full-width column, the yellow primary
on top. Screenshot each screen on a phone.
- **One panel size:** every centred panel (results, pause, challenge, how to
  play, live lobby, settings) is setup's size: `width: min(480px, 100%)`,
  setup's min-height, buttons pinned at the bottom (the results screen too:
  Share / Race again / Menu always in the same thumb spot).
- DESIGN.md gets these lessons: buttons stack vertically (never side by side
  in a centred panel, full width, yellow primary on top, extras as a small
  link below); one panel size; Share is a dare (labelled "Share", the message
  dares a friend and names who you passed).

## 3. Daily generator v2: busier tracks, from today (2026-12-16)

Why today's was boring: 4 corners, all fast sweepers, no hairpin, long
straights. Decided:
- 6-9 corners, 1-2 hairpins guaranteed, short straights, chicanes and S-bends.
- 1 lap, ~40-50 s.
- Starts today: a versioned generator path for dates >= 2026-12-16 (today's
  board resets; it only had a few test times). Dates before stay frozen (the
  freeze test keeps them; add a v2 freeze test).
- Check with `scripts/daily-lab.ts --sim` over a year of dates: corner count,
  hairpins, lap time, drift gain; generation time on a phone.

## 4. Title: Daily, Quick Race, Online

- Daily is the first, biggest card (today's corner count / theme, your rank
  if posted). Tapping it goes straight to today's board step.
- Time Trial moves into Quick Race's setup as a mode toggle.
- "Start here" moves to Daily for first visits. `?daily=` links unchanged.
- Update AGENTS.md (title screen bullet) and e2e (title cards, setup flow).

## 5. Phone push when someone beats your daily time

Web Push (service worker + VAPID) without a new runtime dependency if
possible (aes128gcm + ES256 JWT with node crypto). Ask permission only after a
daily post ("Tell me if someone beats this?"). New table for subscriptions per
device + daily; on a POST that passes someone, notify the passed devices
(rate-limited). iPhone only when installed to the home screen. Secrets:
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` in Vercel (tell the owner the names).

## Handoff prompt

"Read AGENTS.md and docs/daily-main-plan.md, then build the next unfinished
ticket, one PR each, merging as you go."
