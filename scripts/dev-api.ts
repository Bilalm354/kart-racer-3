/**
 * A local stand-in for the /api/challenges functions, with an in-memory
 * database (lost on exit). The e2e test starts it; for `npm run dev`, run it
 * and Vite proxies /api/challenges to it (vite.config.ts).
 *   npx tsx scripts/dev-api.ts [port]     (default 8787)
 */
import { createServer } from 'node:http';
import { handleChallenges } from '../src/shared/challengesApi';
import { MemoryChallengeDb } from '../src/shared/challengesMemoryDb';

const port = Number(process.argv[2] ?? 8787);
const db = new MemoryChallengeDb();

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const t0 = performance.now();
  const out = await handleChallenges(
    new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body: req.method === 'GET' ? undefined : body }),
    db,
  );
  console.log(req.method, req.url, out.status, `${Math.round(performance.now() - t0)} ms`);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(await out.text());
}).listen(port, () => console.log(`challenge API on http://localhost:${port}`));
