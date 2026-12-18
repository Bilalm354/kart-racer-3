/**
 * A local stand-in for the /api/scores, /api/challenges and /api/creator
 * functions, with in-memory databases (lost on exit). The scores board starts
 * with one real autopilot run on Meadow Loop ("Rival bot"), so its ghost works. The e2e test starts it; for
 * `npm run dev`, run it and Vite proxies them to it (vite.config.ts).
 *   npx tsx scripts/dev-api.ts [port]     (default 8787)
 * Creator key: DEV_CREATOR_KEY below (open the game with ?creator=<it>).
 * Discord pings are printed here as "PING ..." instead of being sent, phone pushes as "PUSH ...".
 */
import { createServer } from 'node:http';
import { handleChallenges } from '../src/shared/challengesApi';
import { MemoryChallengeDb } from '../src/shared/challengesMemoryDb';
import { handleCreator } from '../src/shared/creatorApi';
import { MemoryCreatorDb } from '../src/shared/creatorMemoryDb';
import { handleScores, rankPoints, type Db, type ScoreRow } from '../src/shared/scoresApi';
import { TRACK_RULES } from '../src/shared/trackRules';
import { handlePush, pusher } from '../src/shared/pushApi';
import { MemoryPushDb } from '../src/shared/pushMemoryDb';
import { b64url } from '../src/shared/webPush';
import { TRACKS } from '../src/track/tracks';
import { recordTimeTrial } from '../tests/timeTrial';

type ScoreRun = ScoreRow & { trackId: string; ruleset: string; ai: string | null; lapTimes: number[]; replay: unknown; ipHash: string; at: number };

class MemoryScoreDb implements Db {
  rows: ScoreRun[] = [];
  async top(trackId: string, ruleset: string, ai: string, limit: number) {
    const best = new Map<string, ScoreRun>();
    for (const r of this.rows) {
      if (r.trackId !== trackId || r.ruleset !== ruleset || (r.mode === 'bots' && r.ai !== ai)) continue;
      const k = r.name.toLowerCase();
      if (!best.has(k) || r.totalMs < best.get(k)!.totalMs) best.set(k, r);
    }
    return [...best.values()].sort((a, b) => a.totalMs - b.totalMs).slice(0, limit)
      .map(({ id, mode, name, totalMs, bestLapMs, createdAt }) => ({ ...(mode === 'tt' ? { id } : {}), mode, name, totalMs, bestLapMs, createdAt }));
  }
  async topPoints(trackId: string, ruleset: string, limit: number) {
    return rankPoints(this.rows, trackId, ruleset, limit);
  }
  async countSince(ipHash: string, since: Date) {
    return this.rows.filter((r) => r.ipHash === ipHash && r.at > since.getTime()).length;
  }
  async insert(r: Parameters<Db['insert']>[0]) {
    this.rows.push({ ...r, replay: r.replay, id: this.rows.length + 1, createdAt: new Date().toISOString(), at: Date.now() });
  }
  async rename(trackId: string, ruleset: string, from: string, to: string, ipHash: string, replay: unknown) {
    for (const r of this.rows) {
      const same = r.ipHash === ipHash || JSON.stringify(r.replay) === JSON.stringify(replay);
      if (r.trackId === trackId && r.ruleset === ruleset && r.name === from && same) r.name = to;
    }
  }
  async run(id: number) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async bestOf(trackId: string, ruleset: string, name: string) {
    const mine = this.rows.filter((r) => r.trackId === trackId && r.ruleset === ruleset && r.name.toLowerCase() === name.toLowerCase());
    return mine.length ? Math.min(...mine.map((r) => r.totalMs)) : null;
  }
}

const DEV_CREATOR_KEY = 'dev-creator-key-0000';
const port = Number(process.argv[2] ?? 8787);
const db = new MemoryChallengeDb();
const creatorDb = new MemoryCreatorDb();
const scoreDb = new MemoryScoreDb();
// push: throwaway VAPID keys; messages are printed as "PUSH ..." instead of sent
const pushDb = new MemoryPushDb();
const vapidPair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
const vapid = {
  publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', vapidPair.publicKey))),
  privateKey: (await crypto.subtle.exportKey('jwk', vapidPair.privateKey)).d!,
  subject: 'https://localhost',
};
const push = pusher(pushDb, vapid, async (t, msg) => {
  console.log(`PUSH ${t.endpoint} ${JSON.stringify(msg)}`);
  return 'sent';
});
{
  const def = TRACKS.find((t) => t.id === 'meadow-loop')!;
  // item skill 0: a beatable time, so the board has a rung above a good run
  const run = recordTimeTrial(def, def.laps, 0);
  const totalMs = run.lapTimes.reduce((a, b) => a + b, 0);
  await scoreDb.insert({ mode: 'tt', ai: null, trackId: def.id, ruleset: TRACK_RULES[def.id]!.ruleset, name: 'Rival bot', totalMs, bestLapMs: Math.min(...run.lapTimes), lapTimes: run.lapTimes, replay: run.replay, ipHash: 'seed' });
}

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && k !== 'content-length') headers.set(k, v);
  const t0 = performance.now();
  const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body: req.method === 'GET' ? undefined : body });
  const out = req.url?.startsWith('/api/scores')
    ? await handleScores(request, scoreDb, undefined, undefined, push)
    : req.url?.startsWith('/api/push')
    ? await handlePush(request, pushDb, vapid, async () => 'dev')
    : req.url?.startsWith('/api/creator')
    ? await handleCreator(request, creatorDb, db, {
      key: DEV_CREATOR_KEY,
      name: 'Bilal',
      notify: async (text) => {
        console.log(`PING ${text.replace(/\n/g, ' ')}`);
        return true;
      },
    })
    : await handleChallenges(request, db);
  console.log(req.method, req.url, out.status, `${Math.round(performance.now() - t0)} ms`);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(await out.text());
}).listen(port, () => console.log(`challenge API on http://localhost:${port}`));
