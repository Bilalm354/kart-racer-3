import { describe, expect, it } from 'vitest';
import { handlePush, pushMessage, pusher, type PushSub } from '../src/shared/pushApi';
import { MemoryPushDb } from '../src/shared/pushMemoryDb';
import { b64url, encrypt, fromB64url, pushEndpointOk, sendPush, vapidAuth, type PushTarget, type VapidKeys } from '../src/shared/webPush';
import { dailyRule } from '../src/shared/dailyRules';
import { dailyId, todayUtc } from '../src/track/daily';
import { handleScores, type Db } from '../src/shared/scoresApi';
import type { VerifyReplay } from '../src/shared/verifyReplay';

async function vapid(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { publicKey: b64url(pub), privateKey: jwk.d!, subject: 'https://kart.test' };
}

/** a browser's side: its ECDH key pair and auth secret */
async function browser(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const target: PushTarget = { endpoint, p256dh: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), auth: b64url(auth) };
  return { pair, auth, target };
}

async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new Uint8Array(data)));
}
const cat = (...p: Uint8Array[]) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of p) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
const te = (s: string) => new TextEncoder().encode(s);

/** RFC 8291 decryption, as the browser does it (checked once against the http_ece reference library too) */
async function decrypt(b: Awaited<ReturnType<typeof browser>>, body: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, b.pair.privateKey, 256));
  const ua = fromB64url(b.target.p256dh);
  const ikm = await hmac(await hmac(b.auth, shared), cat(te('WebPush: info'), new Uint8Array([0]), ua, asPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(te('Content-Encoding: aes128gcm'), new Uint8Array([0, 1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(te('Content-Encoding: nonce'), new Uint8Array([0, 1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, sealed));
  expect(plain[plain.length - 1]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe('web push', () => {
  it('encrypts so the browser can read it (aes128gcm)', async () => {
    const b = await browser();
    const body = await encrypt(b.target, te('{"title":"hi"}'));
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(await decrypt(b, body)).toBe('{"title":"hi"}');
  });

  it('signs a VAPID JWT the push service can verify', async () => {
    const keys = await vapid();
    const header = await vapidAuth('https://fcm.googleapis.com/fcm/send/abc', keys, 1_000_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(m[4]).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(m[2]!))) as { aud: string; exp: number; sub: string };
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_000_000 + 12 * 3600, sub: 'https://kart.test' });
    const pub = await crypto.subtle.importKey('raw', fromB64url(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(m[3]!), te(`${m[1]}.${m[2]}`))).toBe(true);
  });

  it('only sends to real push services', () => {
    expect(pushEndpointOk('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
    expect(pushEndpointOk('https://web.push.apple.com/QW')).toBe(true);
    expect(pushEndpointOk('https://db5p.notify.windows.com/w/?token=x')).toBe(true);
    expect(pushEndpointOk('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(pushEndpointOk('http://fcm.googleapis.com/x')).toBe(false);
    expect(pushEndpointOk('https://evil.example/fcm.googleapis.com')).toBe(false);
    expect(pushEndpointOk('https://fcm.googleapis.com.evil.example/x')).toBe(false);
    expect(pushEndpointOk('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(pushEndpointOk('https://169.254.169.254/x')).toBe(false);
  });

  it('posts the encrypted message with VAPID, and reports gone subscriptions', async () => {
    const keys = await vapid();
    const b = await browser();
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchOk = (async (url: string, init: RequestInit) => ((seen = { url, init }), new Response(null, { status: 201 }))) as unknown as typeof fetch;
    expect(await sendPush(b.target, { title: 'x' }, keys, fetchOk)).toBe('sent');
    const h = seen!.init.headers as Record<string, string>;
    expect(seen!.url).toBe(b.target.endpoint);
    expect(h['content-encoding']).toBe('aes128gcm');
    expect(h.authorization).toMatch(/^vapid t=/);
    expect(await decrypt(b, seen!.init.body as Uint8Array)).toBe('{"title":"x"}');
    const gone = (async () => new Response(null, { status: 410 })) as unknown as typeof fetch;
    expect(await sendPush(b.target, {}, keys, gone)).toBe('gone');
    const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await sendPush(b.target, {}, keys, down)).toBe('failed');
  });
});

describe('/api/push', () => {
  const id = dailyId(todayUtc());
  const ruleset = dailyRule(id)!.ruleset;
  const ip = async () => 'iphash';
  const sub = (t: PushTarget, extra: Record<string, unknown> = {}) =>
    new Request('https://x/api/push', {
      method: 'POST',
      body: JSON.stringify({ trackId: id, ruleset, name: 'Ada', totalMs: 41_000, subscription: { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, ...extra }),
    });

  it('hands out the public key, or says push is off', async () => {
    const keys = await vapid();
    expect(await (await handlePush(new Request('https://x/api/push'), new MemoryPushDb(), keys, ip)).json()).toEqual({ configured: true, key: keys.publicKey });
    expect(await (await handlePush(new Request('https://x/api/push'), null, null, ip)).json()).toEqual({ configured: false });
  });

  it("saves a subscription to today's daily, once per endpoint, and refuses bad ones", async () => {
    const keys = await vapid();
    const db = new MemoryPushDb();
    const { target } = await browser();
    expect((await handlePush(sub(target), db, keys, ip)).status).toBe(201);
    expect((await handlePush(sub(target, { totalMs: 40_000 }), db, keys, ip)).status).toBe(201);
    expect(db.subs).toHaveLength(1);
    expect(db.subs[0]).toMatchObject({ name: 'Ada', totalMs: 40_000, trackId: id });
    expect((await handlePush(sub({ ...target, endpoint: 'https://evil.example/x' }), db, keys, ip)).status).toBe(422);
    expect((await handlePush(sub({ ...target, auth: 'abc' }), db, keys, ip)).status).toBe(422);
    expect((await handlePush(sub(target, { trackId: 'meadow-loop' }), db, keys, ip)).status).toBe(422);
    expect((await handlePush(sub(target, { ruleset: 'old' }), db, keys, ip)).status).toBe(409);
    expect((await handlePush(sub(target, { name: '<b>' }), db, keys, ip)).status).toBe(422);
    expect((await handlePush(sub(target), null, null, ip)).status).toBe(503);
    const off = new Request('https://x/api/push', { method: 'POST', body: JSON.stringify({ unsubscribe: true, trackId: id, endpoint: target.endpoint }) });
    expect((await handlePush(off, db, keys, ip)).status).toBe(200);
    expect(db.subs).toHaveLength(0);
  });

  it('rate-limits subscribing per IP', async () => {
    const keys = await vapid();
    const db = new MemoryPushDb();
    const { target } = await browser();
    for (let i = 0; i < 20; i++) expect((await handlePush(sub({ ...target, endpoint: `${target.endpoint}${i}` }), db, keys, ip)).status).toBe(201);
    expect((await handlePush(sub(target), db, keys, ip)).status).toBe(429);
  });
});

describe('daily posts push the people they pass', () => {
  const id = dailyId(todayUtc());
  const ruleset = dailyRule(id)!.ruleset;
  const subOf = (name: string, totalMs: number, n: number): PushSub & { ipHash: string } =>
    ({ endpoint: `https://fcm.googleapis.com/${n}`, p256dh: 'k', auth: 'a', trackId: id, ruleset, name, totalMs, ipHash: 'h' });

  async function setup() {
    const db = new MemoryPushDb();
    await db.save(subOf('Bo', 42_000, 1));
    await db.save(subOf('Cy', 45_000, 2));
    await db.save(subOf('Di', 39_000, 3));
    await db.save(subOf('ada', 44_000, 4)); // Ada's own other phone
    const sent: { to: string; msg: ReturnType<typeof pushMessage> }[] = [];
    const send = async (t: PushTarget, msg: unknown) => (sent.push({ to: t.endpoint, msg: msg as ReturnType<typeof pushMessage> }), t.endpoint.endsWith('/2') ? ('gone' as const) : ('sent' as const));
    return { db, sent, p: pusher(db, {} as VapidKeys, send) };
  }

  it('only who was passed: slower now, not slower before, not yourself, once an hour', async () => {
    const { db, sent, p } = await setup();
    await p.passed(id, ruleset, 'Ada', 40_000, 43_000);
    expect(sent.map((s) => s.to)).toEqual(['https://fcm.googleapis.com/1']); // Bo; Cy was already behind
    expect(sent[0]!.msg.body).toBe("Ada beat your 0:42.000 on today's Kart Racer track. Race back?");
    expect(sent[0]!.msg.url).toBe(`/?daily=${todayUtc()}`);
    await p.passed(id, ruleset, 'Eve', 30_000, null);
    // Bo was pushed a moment ago; Cy's phone is gone and its subscription dropped
    expect(sent.map((s) => s.to).slice(1).sort()).toEqual(['https://fcm.googleapis.com/2', 'https://fcm.googleapis.com/3', 'https://fcm.googleapis.com/4']);
    expect(db.subs.map((s) => s.name).sort()).toEqual(['Bo', 'Di', 'ada']);
  });

  it('a score POST on a daily calls the pusher with the poster\'s previous best', async () => {
    const calls: unknown[] = [];
    const base = dailyRule(id)!.minLapMs + 10_000;
    const rows: { name: string; totalMs: number }[] = [{ name: 'ada', totalMs: base + 3000 }];
    const db: Db = {
      top: async () => [],
      topPoints: async () => [],
      countSince: async () => 0,
      insert: async (r) => void rows.push({ name: r.name, totalMs: r.totalMs }),
      run: async () => null,
      bestOf: async (_t, _r, name) => Math.min(...rows.filter((r) => r.name.toLowerCase() === name.toLowerCase()).map((r) => r.totalMs)),
    };
    const trusting: VerifyReplay = (_, lapTimes) => ({ ok: true, lapTimes, totalMs: lapTimes[0]! });
    const push = { passed: async (...a: unknown[]) => void calls.push(a) };
    const post = (totalMs: number) => new Request('https://x/api/scores', { method: 'POST', body: JSON.stringify({ trackId: id, ruleset, name: 'Ada', totalMs, lapTimes: [totalMs], replay: { track: id, ruleset, runs: [] } }) });
    expect((await handleScores(post(base), db, 's', trusting, push)).status).toBe(201);
    expect(calls).toEqual([[id, ruleset, 'Ada', base, base + 3000]]);
    // slower than your best passes nobody
    expect((await handleScores(post(base + 1000), db, 's', trusting, push)).status).toBe(201);
    expect(calls).toHaveLength(1);
  });
});
