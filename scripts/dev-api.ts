/**
 * A local stand-in for the /api/challenges and /api/creator functions, with
 * in-memory databases (lost on exit). The e2e test starts it; for
 * `npm run dev`, run it and Vite proxies them to it (vite.config.ts).
 *   npx tsx scripts/dev-api.ts [port]     (default 8787)
 * Creator key: DEV_CREATOR_KEY below (open the game with ?creator=<it>).
 * Discord pings are printed here as "PING ..." instead of being sent.
 */
import { createServer } from 'node:http';
import { handleChallenges } from '../src/shared/challengesApi';
import { MemoryChallengeDb } from '../src/shared/challengesMemoryDb';
import { handleCreator } from '../src/shared/creatorApi';
import { MemoryCreatorDb } from '../src/shared/creatorMemoryDb';

const DEV_CREATOR_KEY = 'dev-creator-key-0000';
const port = Number(process.argv[2] ?? 8787);
const db = new MemoryChallengeDb();
const creatorDb = new MemoryCreatorDb();

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && k !== 'content-length') headers.set(k, v);
  const t0 = performance.now();
  const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body: req.method === 'GET' ? undefined : body });
  const out = req.url?.startsWith('/api/creator')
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
