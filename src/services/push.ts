/**
 * Phone push for the daily (docs/daily-main-plan.md, ticket 5): after a
 * post on today's daily the results offer "Tell me if someone beats this".
 * The browser subscribes with the server's VAPID key (GET /api/push) and the
 * subscription is filed with the name and time (POST /api/push); the server
 * pushes when a later post passes that time (src/shared/pushApi.ts).
 * public/sw.js shows the notification and opens the day's board on tap.
 */

export type PushSupport =
  /** can subscribe now (asking first if needed) */
  | 'ok'
  /** said yes already: subscriptions are refreshed silently */
  | 'granted'
  /** iPhone / iPad in Safari: only works once added to the Home Screen */
  | 'install'
  /** blocked, or no push in this browser */
  | 'no';

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  // the service worker is only registered in production builds (main.ts)
  const has = import.meta.env.PROD && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!has) return isIos() && !standalone() ? 'install' : 'no';
  if (Notification.permission === 'denied') return 'no';
  return Notification.permission === 'granted' ? 'granted' : 'ok';
}

let key: Promise<string | null> | null = null;
/** the server's VAPID public key, or null when push is off there */
function serverKey(): Promise<string | null> {
  return (key ??= fetch('/api/push')
    .then((r) => (r.ok ? (r.json() as Promise<{ configured?: boolean; key?: string }>) : null))
    .then((j) => (j?.configured && j.key ? j.key : null))
    .catch(() => {
      key = null;
      return null;
    }));
}

/** Is the server set up for push? (Cheap after the first call.) */
export async function pushAvailable(): Promise<boolean> {
  return pushSupport() !== 'no' && (await serverKey()) !== null;
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export interface DailyPost {
  trackId: string;
  ruleset: string;
  name: string;
  totalMs: number;
}

/**
 * Subscribe this browser to pushes about this daily post. `ask` lets it show
 * the permission prompt (only from a tap); without it, it only refreshes an
 * existing yes. Resolves true when the server has it.
 */
export async function subscribeDaily(post: DailyPost, ask: boolean): Promise<boolean> {
  const support = pushSupport();
  if (support !== 'ok' && support !== 'granted') return false;
  const k = await serverKey();
  if (!k) return false;
  if (Notification.permission !== 'granted') {
    if (!ask) return false;
    if ((await Notification.requestPermission()) !== 'granted') return false;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    // a subscription made with another key (keys rotated) can't be pushed to
    const old = sub?.options.applicationServerKey;
    if (sub && old && btoa(String.fromCharCode(...new Uint8Array(old))) !== btoa(String.fromCharCode(...keyBytes(k)))) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k) });
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...post, subscription: sub.toJSON() }),
    });
    return res.ok;
  } catch (e) {
    console.info('No push:', e);
    return false;
  }
}
