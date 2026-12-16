/**
 * Live race rooms on Cloudflare (docs/multiplayer-plan.md, phase 3).
 *
 *   GET /room/KQXT  (WebSocket)  one Durable Object per room code
 *   GET /health
 *
 * The room's rules are src/shared/liveRoom.ts; this file is only the host:
 * it stores the room state (so a hibernated room survives), remembers which
 * seat each socket holds (socket attachments), relays pose frames between
 * the seats and closes rooms that sit idle. It uses the hibernation
 * WebSocket API, so a room waiting in its lobby costs no run time.
 */
import { DurableObject } from 'cloudflare:workers';
import { normalizeCode } from '../../src/shared/challengeRules.js';
import { EMOTE_GAP_MS, MAX_FRAME_BYTES, MAX_FRAMES_PER_S, ROOM_IDLE_MS, parseClientMsg, type ServerMsg } from '../../src/shared/liveProtocol.js';
import { handle, isExpired, nextWake, roomView, settle, type RoomEvent, type RoomState } from '../../src/shared/liveRoom.js';

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  ALLOWED_ORIGINS: string;
}

interface Attachment {
  code: string;
  slot: number | null;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') return new Response('ok');
    const m = /^\/room\/([A-Za-z]{4})$/.exec(url.pathname);
    const code = m ? normalizeCode(m[1]) : null;
    if (!code) return new Response('Not found', { status: 404 });
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const origin = req.headers.get('Origin') ?? '';
    if (!new RegExp(env.ALLOWED_ORIGINS).test(origin)) return new Response('Forbidden', { status: 403 });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    const fwd = new Request(req);
    fwd.headers.set('x-room-code', code);
    return stub.fetch(fwd);
  },
} satisfies ExportedHandler<Env>;

const KEY = 'room';

export class Room extends DurableObject<Env> {
  /** frames per socket in the current second (lost on hibernation, which is fine) */
  private rate = new WeakMap<WebSocket, { second: number; count: number }>();
  private lastEmote = new WeakMap<WebSocket, number>();

  async fetch(req: Request): Promise<Response> {
    const code = req.headers.get('x-room-code') ?? '';
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ code, slot: null } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const att = ws.deserializeAttachment() as Attachment;
    if (!this.allow(ws)) return;
    if (typeof data !== 'string') {
      // a pose frame: straight to the other seat
      if (att.slot === null || data.byteLength > MAX_FRAME_BYTES) return;
      for (const w of this.ctx.getWebSockets()) {
        const a = w.deserializeAttachment() as Attachment;
        if (a.slot !== null && a.slot !== att.slot) safeSend(w, data);
      }
      return;
    }
    const msg = parseClientMsg(data);
    if (!msg) return;
    // a finished race's replay: on to the rival, whose phone checks it
    if (msg.t === 'replay') {
      if (att.slot === null) return;
      const goAt = (await this.ctx.storage.get<RoomState>(KEY))?.goAt ?? null;
      const out = JSON.stringify({ ...msg, slot: att.slot, goAt } satisfies ServerMsg);
      for (const w of this.ctx.getWebSockets()) {
        const a = w.deserializeAttachment() as Attachment;
        if (a.slot !== null && a.slot !== att.slot) safeSend(w, out);
      }
      return;
    }
    // a reaction: to everyone else, at most one per EMOTE_GAP_MS
    if (msg.t === 'emote') {
      const now = Date.now();
      if (att.slot === null || now - (this.lastEmote.get(ws) ?? 0) < EMOTE_GAP_MS) return;
      this.lastEmote.set(ws, now);
      const out = JSON.stringify({ t: 'emote', slot: att.slot, e: msg.e } satisfies ServerMsg);
      for (const w of this.ctx.getWebSockets()) {
        const a = w.deserializeAttachment() as Attachment;
        if (a.slot !== null && a.slot !== att.slot) safeSend(w, out);
      }
      return;
    }
    // pings set the clock: answer at once, no storage
    if (msg.t === 'ping') {
      safeSend(ws, JSON.stringify({ t: 'pong', c: msg.c, s: Date.now() } satisfies ServerMsg));
      return;
    }
    await this.apply(ws, att, { type: 'msg', slot: att.slot, msg });
  }

  async webSocketClose(ws: WebSocket) {
    await this.dropped(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.dropped(ws);
  }

  async alarm() {
    const state = await this.ctx.storage.get<RoomState>(KEY);
    if (!state) return;
    const now = Date.now();
    if (isExpired(state, now)) {
      for (const w of this.ctx.getWebSockets()) w.close(1000, 'room closed');
      await this.ctx.storage.deleteAll();
      return;
    }
    // the "Race starting" banner ran out: everyone to the grid
    if (settle(state, now)) {
      state.touchedAt = now;
      await this.ctx.storage.put(KEY, state);
      this.broadcast(state);
    }
    await this.wake(state);
  }

  /** The next alarm: the end of a start banner, else when the room goes idle. */
  private async wake(state: RoomState) {
    const idle = state.touchedAt + ROOM_IDLE_MS + 1000;
    await this.ctx.storage.setAlarm(Math.min(idle, nextWake(state) ?? idle));
  }

  private broadcast(state: RoomState) {
    for (const w of this.ctx.getWebSockets()) {
      const a = w.deserializeAttachment() as Attachment;
      if (a.slot !== null) safeSend(w, JSON.stringify(roomView(state, a.slot)));
    }
  }

  private async dropped(ws: WebSocket) {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || att.slot === null) return;
    // the player may already be back on a new socket
    const stillHere = this.ctx.getWebSockets().some((w) => {
      if (w === ws) return false;
      return (w.deserializeAttachment() as Attachment).slot === att.slot;
    });
    if (stillHere) return;
    await this.apply(null, att, { type: 'close', slot: att.slot });
  }

  private async apply(ws: WebSocket | null, att: Attachment, ev: RoomEvent) {
    const state = (await this.ctx.storage.get<RoomState>(KEY)) ?? null;
    const r = handle(att.code, state, ev, Date.now());
    if (ws && r.bind !== undefined) {
      att.slot = r.bind;
      ws.serializeAttachment(att);
    }
    if (ws && r.reply) safeSend(ws, JSON.stringify(r.reply));
    if (r.persist) {
      if (r.state) {
        await this.ctx.storage.put(KEY, r.state);
        await this.wake(r.state);
      } else {
        await this.ctx.storage.deleteAll();
      }
    }
    if (r.broadcast && r.state) this.broadcast(r.state);
    if (ws && r.drop) {
      // the seat (if any) is given up: don't report this socket's close as a drop
      att.slot = null;
      ws.serializeAttachment(att);
      ws.close(1000, 'bye');
    }
  }

  private allow(ws: WebSocket): boolean {
    const second = Math.floor(Date.now() / 1000);
    const r = this.rate.get(ws);
    if (!r || r.second !== second) {
      this.rate.set(ws, { second, count: 1 });
      return true;
    }
    return ++r.count <= MAX_FRAMES_PER_S;
  }
}

function safeSend(ws: WebSocket, data: string | ArrayBuffer) {
  try {
    ws.send(data);
  } catch {
    // closing already
  }
}
