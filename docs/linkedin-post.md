# LinkedIn post (draft)

Attach the promo clip (`node scripts/promo-video.mjs`, 31 s, portrait) as a video, and put the link in the text. Keep the link in the post body: LinkedIn shows the preview image (`public/og.png`) under it.

---

I built a kart racer that runs in your phone's browser. 🏁

Kart Racer 3: https://kart-racer-3.vercel.app

Drift to charge boosts, chain boost boxes into a triple boost, and race seven CPU karts, your own ghost, or friends live on their own phones. A new track is generated every day with its own leaderboard.

A few things I'm proud of under the hood:

🔁 The leaderboard can't be faked. Your browser sends the inputs you pressed, not your time. The server replays them through the same physics in about 20 ms and only saves the time if it comes out identical.

🎯 A race played on an iPhone replays bit-for-bit the same on the server. That meant writing my own sin, cos and atan2, because browsers are allowed to round them differently.

📦 No models, textures or sound files. Every kart, track, tree and engine note is generated in code, so the whole game is about 265 KB gzipped.

🌍 Live races for 2 to 4 players run on Cloudflare Durable Objects, with rivals drawn smoothly between network updates.

Built with TypeScript, three.js and Vite, on Vercel and Neon, with Claude Code as my pair programmer. I set the goals and the rules ("Easy must be beatable without drifting", "replays must be bit-exact"), and every change went through unit tests and a phone test run before it shipped.

Set a time on today's track and tell me how you did. 👇

#gamedev #typescript #threejs #webdev
