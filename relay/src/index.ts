/**
 * Foresail's relay. A PC and its phones each connect to the same room, and what one sends reaches the other.
 * Everything that passes through is locked with keys this never sees, and none of it is kept.
 *
 * To the PC, every message starts with a byte saying which phone it's from. The same goes for its replies.
 */
import { DurableObject } from "cloudflare:workers";

interface Env { ROOMS: DurableObjectNamespace<Room>; ASSETS: Fetcher }
interface Who { pc?: true; slot: number; /** Turned away, and about to leave. */ out?: true }

const PHONES = 8;
const LARGEST = 1_000_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, room, side] = /^\/room\/([\w-]{22})\/(pc|phone)$/.exec(url.pathname) ?? [];
    if (!room) return env.ASSETS.fetch(request);
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Foresail connects here.", { status: 426 });
    // Other websites have no business here. The app itself comes from tauri.localhost.
    const from = request.headers.get("Origin");
    if (side === "phone" && from !== url.origin) return new Response("Not from here.", { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
  },
} satisfies ExportedHandler<Env>;

const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered without waking up, so an idle connection costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request) {
    const pc = new URL(request.url).pathname.endsWith("/pc");
    const { 0: theirs, 1: ours } = new WebSocketPair();
    const headers = new Headers();
    const owner = await this.ctx.storage.get<string>("owner");
    if (pc) {
      // Browsers can't add headers to a connection, except for this one.
      const [, token] = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(/,\s*/);
      if (!token || !/^[\w-]{43}$/.test(token)) return new Response("No token.", { status: 401 });
      const mine = await hash(token);
      // The first PC to open a room keeps it.
      if (owner && owner !== mine) return new Response("This room belongs to another PC.", { status: 403 });
      if (!owner) await this.ctx.storage.put("owner", mine);
      headers.set("Sec-WebSocket-Protocol", "foresail");
      for (const old of this.ctx.getWebSockets("pc")) old.close(4001, "Opened again");
      this.ctx.acceptWebSocket(ours, ["pc"]);
      ours.serializeAttachment({ pc: true, slot: 0 } satisfies Who);
      // Phones that waited say hello again.
      for (const phone of this.ctx.getWebSockets("phone")) phone.send("pc here");
    } else {
      if (!owner) return new Response("There's no such room.", { status: 404 });
      const taken = new Set(this.ctx.getWebSockets("phone").filter(here).map((w) => who(w).slot));
      const slot = Array.from({ length: PHONES }, (_, i) => i + 1).find((s) => !taken.has(s));
      if (!slot) return new Response("Too many phones.", { status: 429 });
      this.ctx.acceptWebSocket(ours, ["phone", `phone ${slot}`]);
      ours.serializeAttachment({ slot } satisfies Who);
      // The place may have been someone else's a moment ago.
      this.pc()?.send(`came ${slot}`);
      ours.send(this.pc() ? "pc here" : "pc away");
    }
    return new Response(null, { status: 101, webSocket: theirs, headers });
  }

  private pc = () => this.ctx.getWebSockets("pc").find(here);
  private phone = (slot: number) => this.ctx.getWebSockets(`phone ${slot}`).find(here);

  webSocketMessage(from: WebSocket, message: string | ArrayBuffer) {
    const { pc, slot, out: gone } = who(from);
    if (gone) return from.close(4003, "Turned away");
    if (typeof message === "string") {
      // The only thing said in the open: a PC turning a phone away.
      const [, out] = /^drop (\d)$/.exec(message) ?? [];
      const phone = pc && out ? this.phone(Number(out)) : undefined;
      // It closes the connection itself, which is instant. From this end it takes ten seconds.
      phone?.send("turned away");
      phone?.serializeAttachment({ slot: Number(out), out: true } satisfies Who);
      return;
    }
    if (message.byteLength > LARGEST) return from.close(1009, "Too large");
    const bytes = new Uint8Array(message);
    if (pc) return void this.phone(bytes[0])?.send(bytes.subarray(1));
    const on = new Uint8Array(bytes.length + 1);
    on[0] = slot;
    on.set(bytes, 1);
    this.pc()?.send(on);
  }

  webSocketClose(from: WebSocket) {
    this.left(from);
  }
  webSocketError(from: WebSocket) {
    this.left(from);
  }
  private left(from: WebSocket) {
    // Without this, the other end waits ten seconds before it believes the connection is over.
    try {
      from.close(1000);
    } catch {
      // It was closed from here already.
    }
    const { pc, slot } = who(from);
    if (!pc) {
      if (!this.phone(slot)) this.pc()?.send(`left ${slot}`);
    }
    else if (!this.pc()) for (const phone of this.ctx.getWebSockets("phone")) phone.send("pc away");
  }
}

const who = (w: WebSocket) => w.deserializeAttachment() as Who;
const here = (w: WebSocket) => w.readyState === WebSocket.OPEN && !who(w).out;
