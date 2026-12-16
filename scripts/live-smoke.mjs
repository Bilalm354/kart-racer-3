// Three fake players against a live race server: create, pick the track, join,
// ready, the 5 s "Race starting" banner (the room's alarm ends it), relay a
// pose frame to both others, finish all three. Used on `wrangler dev` (npm run dev in party/) and,
// after each deploy, the real worker (.github/workflows/live.yml).
//   node scripts/live-smoke.mjs ws://127.0.0.1:8790 [origin]
const base = process.argv[2] ?? 'ws://127.0.0.1:8790';
const origin = process.argv[3] ?? 'http://localhost:5173';
const LETTERS = 'BCDFGHJKMNPQRSTVWXYZ';
const code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const token = () => Array.from({ length: 24 }, () => 'abcdefghijklmnop'[Math.floor(Math.random() * 16)]).join('');

function player(name) {
  // Node's WebSocket sends no Origin header unless given one
  const ws = new WebSocket(`${base}/room/${code}`, { headers: { Origin: origin } });
  ws.binaryType = 'arraybuffer';
  const inbox = [];
  const waiters = [];
  ws.addEventListener('message', (e) => {
    const m = typeof e.data === 'string' ? JSON.parse(e.data) : { t: 'binary', bytes: e.data.byteLength };
    inbox.push(m);
    for (const w of [...waiters]) if (w.test(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const opened = new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', () => rej(new Error(`${name}: could not connect to ${base}`)));
  });
  return {
    opened,
    send: (m) => ws.send(typeof m === 'string' || m instanceof ArrayBuffer ? m : JSON.stringify(m)),
    wait(test, what) {
      const hit = inbox.find(test);
      if (hit) { inbox.splice(inbox.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((resolve, reject) => {
        waiters.push({ test, resolve });
        setTimeout(() => reject(new Error(`${name}: timed out waiting for ${what}`)), 10_000);
      });
    },
    close: () => ws.close(),
  };
}

const t0 = Date.now();
const a = player('A');
await a.opened;
a.send({ t: 'hello', name: 'Smoke A', token: token(), create: { trackId: 'meadow-loop', ruleset: 'smoke' } });
await a.wait((m) => m.t === 'room' && m.you === 0, 'room (A)');
// the creator picks the first track; nobody can ready before
a.send({ t: 'course', tracks: [{ trackId: 'meadow-loop', ruleset: 'smoke' }] });
await a.wait((m) => m.t === 'room' && m.picked === true, 'picked');
const pong = (a.send({ t: 'ping', c: 1 }), await a.wait((m) => m.t === 'pong', 'pong'));
if (Math.abs(pong.s - Date.now()) > 60_000) throw new Error('server clock is off');

const b = player('B');
await b.opened;
b.send({ t: 'hello', name: 'Smoke B', token: token() });
await b.wait((m) => m.t === 'room' && m.you === 1, 'room (B)');
const c = player('C');
await c.opened;
c.send({ t: 'hello', name: 'Smoke C', token: token() });
await c.wait((m) => m.t === 'room' && m.you === 2, 'room (C)');
a.send({ t: 'ready', ready: true });
b.send({ t: 'ready', ready: true });
c.send({ t: 'ready', ready: true });
await a.wait((m) => m.t === 'room' && m.phase === 'starting', 'starting banner');
const go = await a.wait((m) => m.t === 'room' && m.phase === 'countdown', 'countdown');

// one pose frame from A arrives at B as is
const frame = new Float32Array([1, 1, 0.1, 1, 0, 2, 0, 20, 0, 5]).buffer;
a.send(frame);
for (const p of [b, c]) {
  const got = await p.wait((m) => m.t === 'binary', 'pose relay');
  if (got.bytes !== frame.byteLength) throw new Error('pose frame changed in transit');
}

await new Promise((r) => setTimeout(r, Math.max(0, go.goAt - pong.s + 200)));
a.send({ t: 'finish', ms: 61000 });
b.send({ t: 'finish', ms: 60500 });
c.send({ t: 'finish', ms: 62000 });
const done = await b.wait((m) => m.t === 'room' && m.phase === 'done', 'done');
if (done.slots[1].finishMs !== 60500) throw new Error('finish not recorded');
for (const p of [a, b, c]) {
  p.send({ t: 'leave' });
  p.close();
}
console.log(`live smoke ok: room ${code}, ${Date.now() - t0} ms`);
