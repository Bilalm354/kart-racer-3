/**
 * Vercel Web Analytics: anonymous visits plus three game events. No cookies,
 * names, times or codes: an event is only its name and the kind of race.
 *
 * Custom events need Vercel's Pro plan, and this project is on Hobby, so each
 * event is sent as a page view of a made-up page: `/event/race-started/daily`
 * (route `/event/race-started`). They show under Pages in the dashboard.
 *
 * The script comes from the site itself (/_vercel/insights), so there is no
 * package and a blocker only costs the count, never the game.
 */
export type GameEvent = 'race-started' | 'race-finished' | 'score-saved';
/** What was raced: all an event says besides its name. */
export type RaceKind = 'quick-race' | 'grand-prix' | 'time-trial' | 'all-tracks' | 'daily' | 'rampage' | 'knockout' | 'online' | 'challenge';

type Send = (command: string, payload: unknown) => void;
interface VaWindow {
  va?: Send;
  vaq?: unknown[];
}

let send: Send | null = null;

/** Only the page: links carry room codes, challenge codes and the owner's key in the query. */
export function withoutQuery(url: string): string {
  return url.split(/[?#]/)[0]!;
}

/** The real site only: not localhost, and not a ?bot or ?test run. */
export function shouldCount(host: string, search: string, prod: boolean): boolean {
  const q = new URLSearchParams(search);
  return prod && host.endsWith('.vercel.app') && !q.has('bot') && !q.has('test');
}

/** The page view an event is sent as. */
export function eventPage(event: GameEvent, kind: RaceKind): { route: string; path: string } {
  return { route: `/event/${event}`, path: `/event/${event}/${kind}` };
}

export function startAnalytics() {
  if (!shouldCount(location.hostname, location.search, import.meta.env.PROD)) return;
  const w = window as unknown as VaWindow;
  // calls wait in this queue until the script has loaded
  w.va ??= (...args) => void (w.vaq ??= []).push(args);
  send = (command, payload) => w.va?.(command, payload);
  send('beforeSend', (e: { url: string }) => ({ ...e, url: withoutQuery(e.url) }));
  const script = document.createElement('script');
  script.src = '/_vercel/insights/script.js';
  script.defer = true;
  // visits are sent below, once each: the game is one page
  script.dataset.disableAutoTrack = '1';
  document.head.appendChild(script);
  send('pageview', { route: '/', path: '/' });
}

export function trackEvent(event: GameEvent, kind: RaceKind) {
  send?.('pageview', eventPage(event, kind));
}
