import { describe, expect, it } from 'vitest';
import { MemoryChallengeDb } from '../src/shared/challengesMemoryDb';
import {
  discordWebhook, handleCreator, PING_LIMITS, pingText, type CreatorOptions, type CreatorView, type PingResult,
} from '../src/shared/creatorApi';
import { MemoryCreatorDb } from '../src/shared/creatorMemoryDb';
import { TRACK_RULES } from '../src/shared/trackRules';
import { verifyReplay, type VerifyReplay } from '../src/shared/verifyReplay';
import { TRACKS } from '../src/track/tracks';
import { recordTimeTrial } from './timeTrial';

const meadow = TRACKS[0]!;
const RULESET = TRACK_RULES[meadow.id]!.ruleset;
const KEY = 'creator-key-1234567890';
const DEV_A = 'device-aaaaaaaaaaaaaaaa';
const DEV_B = 'device-bbbbbbbbbbbbbbbb';
const T0 = Date.UTC(2026, 11, 14, 12);
const HOUR = 3600 * 1000;

const sum = (laps: number[]) => laps.reduce((x, y) => x + y, 0);
const trusting: VerifyReplay = (_, lapTimes, _r, opts) => ({
  ok: true, lapTimes, totalMs: sum(lapTimes), ghost: opts?.ghost ? { lapMs: sum(lapTimes), interval: 0.05, data: [] } : undefined,
});
/** three lap times adding up to `totalMs` */
const split = (totalMs: number) => {
  const l = Math.floor(totalMs / 3);
  return [l, l, totalMs - 2 * l];
};

type Body = CreatorView & { error?: string; stored?: boolean; ping?: PingResult; code?: string; board?: { name: string; totalMs: number; tries: number }[] };

function api(opts: Partial<CreatorOptions> = {}) {
  const db = new MemoryCreatorDb();
  const chDb = new MemoryChallengeDb();
  const sent: string[] = [];
  let now = T0;
  let up = true;
  const notify = async (text: string) => {
    if (up) sent.push(text);
    return up;
  };
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await handleCreator(
      new Request(`https://kart.test${path}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'x-forwarded-for': '1.2.3.4', ...headers },
      }),
      db, chDb,
      { key: KEY, notify, verify: trusting, now: () => now, salt: 'salt', ...opts },
    );
    return { status: res.status, body: (await res.json()) as Body };
  };
  return {
    db, chDb, sent, call,
    tick: (ms: number) => (now += ms),
    discordDown: () => (up = false),
    upload: (totalMs: number, key = KEY, extra: object = {}) =>
      call('POST', '/api/creator/ghost', { trackId: meadow.id, ruleset: RULESET, lapTimes: split(totalMs), replay: { v: 3 }, ...extra }, { 'x-creator-key': key }),
    get: (key?: string) => call('GET', `/api/creator?t=${meadow.id}`, undefined, key ? { 'x-creator-key': key } : {}),
    challenge: (totalMs: number, deviceId = DEV_B, ip = '5.6.7.8', extra: object = {}) =>
      call('POST', '/api/creator/challenge', { trackId: meadow.id, ruleset: RULESET, name: 'Bo', deviceId, lapTimes: split(totalMs), replay: { v: 3 }, ...extra }, { 'x-forwarded-for': ip }),
  };
}

describe('creator ghost', () => {
  it('only the device with the key uploads, and only a faster run replaces the stored one', async () => {
    const t = api();
    expect((await t.get()).body).toMatchObject({ name: 'Bilal', totalMs: null, ghost: null, creator: false });
    expect((await t.upload(90_000, 'wrong-key-wrong-key')).status).toBe(401);
    expect((await t.upload(90_000, '')).status).toBe(401);
    expect((await t.upload(90_000)).body).toMatchObject({ stored: true, totalMs: 90_000 });
    expect((await t.upload(93_000)).body).toMatchObject({ stored: false, totalMs: 90_000 });
    expect((await t.upload(88_500)).body).toMatchObject({ stored: true, totalMs: 88_500 });
    const view = (await t.get(KEY)).body;
    expect(view).toMatchObject({ totalMs: 88_500, creator: true, ruleset: RULESET });
    expect(view.ghost).toMatchObject({ lapMs: 88_500 });
  });

  it('is off without a (long enough) CREATOR_KEY, and refuses old rules, old builds or silly laps', async () => {
    expect((await api({ key: undefined }).upload(90_000, 'x')).status).toBe(503);
    expect((await api({ key: 'short' }).upload(90_000, 'short')).status).toBe(503);
    const t = api();
    expect((await t.upload(90_000, KEY, { ruleset: 'old00000' })).body.error).toMatch(/Reload/);
    expect((await t.upload(30)).status).toBe(422);
    // a build from before 3-lap runs sends one lap time
    expect((await t.upload(90_000, KEY, { lapTimes: undefined, lapMs: 30_000 })).body.error).toMatch(/Reload/);
    expect((await t.call('GET', '/api/creator?t=nope')).status).toBe(404);
  });

  it('a real Time Trial verifies and the server records its whole-run ghost', async () => {
    const t = api({ verify: verifyReplay });
    const tt = recordTimeTrial(meadow);
    const res = await t.call('POST', '/api/creator/ghost', { trackId: meadow.id, ruleset: RULESET, lapTimes: tt.lapTimes, replay: JSON.parse(JSON.stringify(tt.replay)) }, { 'x-creator-key': KEY });
    expect(res.status).toBe(201);
    expect((await t.get()).body.ghost).toMatchObject({ lapMs: sum(tt.lapTimes), laps: tt.lapTimes });
    const edited = [tt.lapTimes[0]! - 400, ...tt.lapTimes.slice(1)];
    const bad = await t.call('POST', '/api/creator/ghost', { trackId: meadow.id, ruleset: RULESET, lapTimes: edited, replay: tt.replay }, { 'x-creator-key': KEY });
    expect(bad.body.error).toMatch(/reproduce/);
  });
});

describe('challenge the creator', () => {
  it('needs the creator to have a time there first', async () => {
    const t = api();
    const res = await t.challenge(93_000);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Bilal hasn't set a time/);
    expect(t.sent).toHaveLength(0);
  });

  it('makes a normal challenge with the run as attempt 1, and pings once with the link', async () => {
    const t = api();
    await t.upload(90_000);
    const res = await t.challenge(93_702);
    expect(res.status).toBe(201);
    expect(res.body.ping).toBe('sent');
    expect(res.body.code).toMatch(/^[A-Z]{4}$/);
    expect(res.body.board).toEqual([{ name: 'Bo', totalMs: 93_702, tries: 1, you: true }]);
    const ch = t.chDb.challenges.get(res.body.code!)!;
    expect(ch).toMatchObject({ trackId: meadow.id, creatorName: 'Bo' });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toContain(`https://kart.test/?c=${res.body.code}`);
    expect(t.sent[0]).toContain('**Bo** challenged you on Meadow Loop: 1:33.702 over 3 laps (3.702s behind you)');
    // nothing personal in the stored ping row
    expect(JSON.stringify(t.db.pings)).not.toContain(DEV_B);
    expect(JSON.stringify(t.db.pings)).not.toContain('5.6.7.8');
  });

  it('rate limits: one ping per visitor an hour (device or IP), 20 a day from everyone', async () => {
    const t = api();
    await t.upload(90_000);
    expect((await t.challenge(93_000)).body.ping).toBe('sent');
    // same device, new IP; same IP, new device: both limited, but the challenge is still made
    const again = await t.challenge(93_000, DEV_B, '9.9.9.9');
    expect(again.status).toBe(201);
    expect(again.body.ping).toBe('limited');
    expect((await t.challenge(93_000, DEV_A, '5.6.7.8')).body.ping).toBe('limited');
    t.tick(PING_LIMITS.perVisitorMs + 1);
    expect((await t.challenge(93_000)).body.ping).toBe('sent');
    expect(t.sent).toHaveLength(2);

    const day = api();
    await day.upload(90_000);
    for (let i = 0; i < PING_LIMITS.dayMax; i++) {
      const dev = `device-${String(i).padStart(16, '0')}`;
      expect((await day.challenge(93_000, dev, `10.0.0.${i}`)).body.ping).toBe('sent');
      day.tick(60 * 1000);
    }
    expect((await day.challenge(93_000, DEV_A, '10.0.1.1')).body.ping).toBe('limited');
    day.tick(24 * HOUR);
    expect((await day.challenge(93_000, DEV_A, '10.0.1.1')).body.ping).toBe('sent');
  });

  it('CREATOR_PINGS=off and a missing webhook stop the ping, not the challenge', async () => {
    for (const opts of [{ pings: 'off' }, { pings: ' OFF ' }, { notify: null }]) {
      const t = api(opts);
      await t.upload(90_000);
      const res = await t.challenge(93_000);
      expect(res.status).toBe(201);
      expect(res.body.ping).toBe('off');
      expect(t.sent).toHaveLength(0);
    }
  });

  it('a webhook that fails is reported and does not use up the hour', async () => {
    const t = api();
    await t.upload(90_000);
    t.discordDown();
    expect((await t.challenge(93_000)).body.ping).toBe('failed');
    expect(t.db.pings).toHaveLength(0);
  });

  it('no run, no ping: a replay that does not verify makes nothing', async () => {
    const t = api({ verify: () => ({ ok: false, error: 'Replay does not finish the race' }) });
    await t.db.putGhost({ trackId: meadow.id, ruleset: RULESET, totalMs: 90_000, replay: {}, ghost: {}, updatedAt: '' });
    const res = await t.challenge(93_000);
    expect(res.status).toBe(422);
    expect(t.chDb.challenges.size).toBe(0);
    expect(t.sent).toHaveLength(0);
    expect((await t.challenge(93_000, DEV_B, '5.6.7.8', { name: '' })).status).toBe(422);
  });
});

describe('invite the creator to a live race', () => {
  const invite = (t: ReturnType<typeof api>, deviceId = DEV_B, ip = '5.6.7.8', extra: object = {}) =>
    t.call('POST', '/api/creator/invite', { trackId: meadow.id, liveCode: 'KQXT', name: 'Bo', deviceId, ...extra }, { 'x-forwarded-for': ip });

  it('pings with the live room link, no lap needed, under the same rate limits', async () => {
    const t = api();
    const res = await invite(t);
    expect(res.status).toBe(200);
    expect(res.body.ping).toBe('sent');
    expect(t.sent[0]).toContain('**Bo** invites you to a live race on Meadow Loop');
    expect(t.sent[0]).toContain('https://kart.test/?r=KQXT');
    expect((await invite(t, DEV_B, '9.9.9.9')).body.ping).toBe('limited');
    expect(t.sent).toHaveLength(1);
    expect(JSON.stringify(t.db.pings)).not.toContain('5.6.7.8');
  });

  it('refuses a bad code or track, and stays quiet when pings are off', async () => {
    const t = api();
    expect((await invite(t, DEV_B, '1.1.1.1', { liveCode: 'no!' })).status).toBe(422);
    expect((await invite(t, DEV_B, '1.1.1.1', { trackId: 'nope' })).status).toBe(422);
    expect((await invite(api({ pings: 'off' }))).body.ping).toBe('off');
    expect(t.sent).toHaveLength(0);
  });
});

describe('discord webhook', () => {
  it('posts the text with mentions switched off', async () => {
    let got: { url: string; body: unknown } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      got = { url, body: JSON.parse(String(init.body)) };
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    expect(await discordWebhook('https://discord.test/hook', fake)('hi @everyone')).toBe(true);
    expect(got).toEqual({ url: 'https://discord.test/hook', body: { content: 'hi @everyone', allowed_mentions: { parse: [] } } });
    const broken = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    expect(await discordWebhook('https://discord.test/hook', broken)('x')).toBe(false);
  });

  it('says faster, behind or level', () => {
    const base = { player: 'Bo', trackId: meadow.id, creatorTotalMs: 90_000, url: 'u' };
    expect(pingText({ ...base, totalMs: 89_000 })).toContain('1.000s faster than you');
    expect(pingText({ ...base, totalMs: 90_000 })).toContain('dead level');
  });

  it('adds the live race link when the visitor waits in one', () => {
    const base = { player: 'Bo', trackId: meadow.id, creatorTotalMs: 90_000, totalMs: 89_000, url: 'u' };
    expect(pingText(base)).not.toContain('live');
    expect(pingText({ ...base, liveUrl: 'https://x/?r=KQXT' })).toContain('live in the next 10 minutes: https://x/?r=KQXT');
  });
});

describe('ntfy and test pings', () => {
  it('ntfy posts the text to the topic, with the link as the tap action', async () => {
    const { ntfyTopic, allOf } = await import('../src/shared/creatorApi');
    let got: { url: string; init: RequestInit } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      got = { url, init };
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await ntfyTopic('kr3-secret', 'https://ntfy.sh/', fake)('Bo challenged you\nhttps://k/?c=BCDF', 'https://k/?c=BCDF')).toBe(true);
    expect(got!.url).toBe('https://ntfy.sh/kr3-secret');
    expect(got!.init.body).toBe('Bo challenged you');
    expect((got!.init.headers as Record<string, string>).click).toBe('https://k/?c=BCDF');
    expect((got!.init.headers as Record<string, string>).priority).toBe('high'); // or Android doesn't pop it up
    expect(allOf([])).toBeNull();
    const no = async () => false;
    const yes = async () => true;
    expect(await allOf([no, yes])!('x')).toBe(true);
    expect(await allOf([no])!('x')).toBe(false);
  });

  it('the owner can send a test ping with the key, nobody else can', async () => {
    const t = api();
    expect((await t.call('POST', '/api/creator/test', {})).status).toBe(401);
    const res = await t.call('POST', '/api/creator/test', {}, { 'x-creator-key': KEY });
    expect(res.body.ping).toBe('sent');
    expect(t.sent[0]).toMatch(/Test ping/);
    expect(t.db.pings).toHaveLength(0);
  });
});
