/**
 * Web Push without a library: the message is encrypted for the browser
 * (RFC 8291, aes128gcm) and signed with the site's VAPID key (RFC 8292,
 * an ES256 JWT). Only web-standard crypto, so it runs in Node 20+ and in
 * tests. Keys are base64url: the public key is the 65-byte uncompressed
 * P-256 point, the private key its 32-byte scalar.
 */

export interface PushTarget {
  endpoint: string;
  /** the browser's P-256 public key, base64url */
  p256dh: string;
  /** the browser's 16-byte auth secret, base64url */
  auth: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** who runs the site: a mailto: or https: URL */
  subject: string;
}

type Bytes = Uint8Array<ArrayBuffer>;

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text: string): Bytes {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const utf8 = (s: string): Bytes => new TextEncoder().encode(s);

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new Uint8Array(data)));
}

/** HKDF with one output block (all we need is ≤ 32 bytes). */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Bytes> {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

/** A valid browser key: an uncompressed P-256 point and a 16-byte secret. */
export function validTarget(t: PushTarget): boolean {
  try {
    return fromB64url(t.p256dh).length === 65 && fromB64url(t.p256dh)[0] === 4 && fromB64url(t.auth).length === 16;
  } catch {
    return false;
  }
}

/**
 * The encrypted body (RFC 8291): salt, record size, our one-off public key,
 * then the AES-GCM ciphertext of the payload and its 0x02 end delimiter.
 * `salt` and `local` are for tests; normally both are fresh each message.
 */
export async function encrypt(
  target: PushTarget,
  payload: Uint8Array,
  salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16)),
  local?: CryptoKeyPair,
): Promise<Bytes> {
  const uaPublic = fromB64url(target.p256dh);
  const authSecret = fromB64url(target.auth);
  const pair = local ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, pair.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(utf8('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, concat(utf8('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = await hkdf(salt, ikm, concat(utf8('Content-Encoding: nonce'), new Uint8Array([0])), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, sealed);
}

/** The VAPID `Authorization` header for a push service (`aud` = its origin). */
export async function vapidAuth(endpoint: string, keys: VapidKeys, now = Date.now()): Promise<string> {
  const pub = fromB64url(keys.publicKey);
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: b64url(pub.slice(1, 33)),
    y: b64url(pub.slice(33, 65)),
    d: keys.privateKey,
    ext: true,
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o: unknown) => b64url(utf8(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: keys.subject,
  })}`;
  // WebCrypto signs ECDSA as raw r || s, which is what a JWT wants
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned)));
  return `vapid t=${unsigned}.${b64url(sig)}, k=${keys.publicKey}`;
}

/**
 * Push services we send to. Anything else is refused at subscribe time, so a
 * stored "endpoint" can never point the server at another host.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com', 'web.push.apple.com'];
const PUSH_SUFFIXES = ['.push.apple.com', '.notify.windows.com'];

export function pushEndpointOk(endpoint: string): boolean {
  if (endpoint.length > 600) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_SUFFIXES.some((s) => host.endsWith(s));
}

/** What happened to one message: sent, the subscription is gone (delete it), or a failure to ignore. */
export type PushResult = 'sent' | 'gone' | 'failed';

export async function sendPush(
  target: PushTarget,
  payload: unknown,
  keys: VapidKeys,
  fetchFn: typeof fetch = fetch,
  ttlSeconds = 6 * 3600,
): Promise<PushResult> {
  if (!pushEndpointOk(target.endpoint) || !validTarget(target)) return 'gone';
  try {
    const body = await encrypt(target, utf8(JSON.stringify(payload)));
    const res = await fetchFn(target.endpoint, {
      method: 'POST',
      headers: {
        authorization: await vapidAuth(target.endpoint, keys),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(ttlSeconds),
        urgency: 'normal',
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
