/**
 * What the PC and a phone say to each other, and how it's kept private. The relay in between only passes on
 * bytes it can't read: the first key is in the QR code, after the # in the link, which browsers never send anywhere.
 */
import type { Item, Mode } from "./types";

/* ---- What's said ---- */

export interface ChatRow {
  id: string;
  title: string;
  agentId: string;
  project: string;
  status: "idle" | "working" | "waiting" | "failed";
  unread: boolean;
  pinned?: boolean;
  updatedAt: number;
  startedAt?: number;
}

export interface ModelRow { id: string; name: string; group?: string; older?: boolean }

/** Part of a conversation, without anything the phone has no use for. */
export type Slim = Pick<Item, "id" | "kind"> & Record<string, any>;

export type FromPc =
  | { t: "list"; chats: ChatRow[]; agents: { id: string; name: string; color: string; ready: boolean }[]; projects: { id: string; name: string }[]; usual: { agentId: string; projectId: string; mode: Mode } }
  /** What each agent offers, and the model it uses unless another is picked. On its own, since it can be long and hardly ever changes. */
  | { t: "models"; agents: Record<string, { usual: string; models: ModelRow[] }> }
  /** `order` is every item showing, `set` the new and changed ones, `add` what was written onto the end of some. */
  | { t: "chat"; id: string; order: string[]; set: Slim[]; add: Record<string, string>; earlier: boolean; queued: string[] }
  | { t: "gone"; id: string }
  | { t: "done"; n: string; error?: string; id?: string };

export type FromPhone =
  | { t: "hi"; name: string }
  | { t: "open"; id: string | null; count?: number }
  | ({ n: string } & (
      | { t: "send"; id: string; text: string }
      | { t: "new"; text: string; agentId: string; projectId: string; model?: string }
      | { t: "answer"; id: string; item: string; allow: boolean }
      | { t: "reply"; id: string; item: string; answers: Record<string, string> }
      | { t: "stop"; id: string }
      /** Stops one subagent, and leaves the rest going. */
      | { t: "stopHelper"; id: string; item: string }
    ));

/* ---- Bytes ---- */

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = new TextEncoder();
export const random = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length));
export const toText = (b: Bytes) => btoa(Array.from(b, (n) => String.fromCharCode(n)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
export const toBytes = (s: string): Bytes => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const join = (...parts: Bytes[]): Bytes => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (all.set(p, at), (at += p.length));
  return all;
};

/* ---- The link in the QR code ---- */

export interface Invite { room: string; phone: string; key: Bytes }
export const linkFor = (relay: string, { room, phone, key }: Invite) => `${relay}/#${room}.${phone}.${toText(key)}`;
export function readLink(link: string): Invite | undefined {
  const [, room, phone, key] = /#([\w-]{22})\.([\w-]{12})\.([\w-]{43})$/.exec(link.trim()) ?? [];
  return key ? { room, phone, key: toBytes(key) } : undefined;
}

/* ---- Keys ---- */

const derive = async (secret: Bytes, salt: Bytes, use: string): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: utf8.encode(`foresail ${use}`) }, await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]), 256));
const locker = (key: Bytes) => crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);

/** One half of agreeing on a new key. What's sent is locked with the key from the QR code, so only someone who saw it can take part. */
async function newHalf(invite: Bytes, mine: "pc" | "phone") {
  const theirs = mine === "pc" ? "phone" : "pc";
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const lock = await locker(await derive(invite, new Uint8Array(0), "pairing"));
  const iv = random(12);
  const open = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const send = toText(join(iv, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8.encode(mine) }, lock, open))));
  return {
    send,
    /** The key both sides end up with. A photo of the QR code isn't enough to work it out afterwards. */
    async finish(received: string) {
      const all = toBytes(received);
      const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: utf8.encode(theirs) }, lock, all.slice(12));
      const other = await crypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);
      return derive(new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: other }, pair.privateKey, 256)), invite, "phone key");
    },
  };
}

/** Locks and unlocks messages, each with its own number, so none can be repeated, dropped or moved without it showing. */
async function channel<Out, In>(key: Bytes, salt: Bytes, mine: "pc" | "phone") {
  const [out, into] = await Promise.all((mine === "pc" ? ["pc", "phone"] : ["phone", "pc"]).map(async (from) => locker(await derive(key, salt, `from ${from}`))));
  const numbered = (n: number) => {
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setBigUint64(4, BigInt(n));
    return iv;
  };
  let sent = 0;
  let got = 0;
  return {
    lock: async (m: Out): Promise<Bytes> => {
      const iv = numbered(sent++);
      return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, out, utf8.encode(JSON.stringify(m))));
    },
    unlock: async (b: Bytes): Promise<In> => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: numbered(got++) }, into, b))),
  };
}
export type PcChannel = Awaited<ReturnType<typeof channel<FromPc, FromPhone>>>;
export type PhoneChannel = Awaited<ReturnType<typeof channel<FromPhone, FromPc>>>;

/* ---- Saying hello ---- */

interface Hello { v: 1; phone?: string; salt: string; half?: string }
const pack = (h: Hello): Bytes => utf8.encode(JSON.stringify(h));
const unpack = (b: Bytes): Hello => {
  const h = JSON.parse(new TextDecoder().decode(b));
  if (h?.v !== 1 || typeof h.salt !== "string") throw new Error("This phone needs a newer version of Foresail.");
  return h;
};

/** The phone goes first. `key` is what was agreed on before, or `invite` what the QR code said. */
export async function phoneHello(phone: string, known: { key: Bytes } | { invite: Bytes }) {
  const salt = random(16);
  const half = "invite" in known ? await newHalf(known.invite, "phone") : undefined;
  return {
    send: pack({ v: 1, phone, salt: toText(salt), half: half?.send }),
    async finish(answer: Bytes) {
      const h = unpack(answer);
      const key = "key" in known ? known.key : await half!.finish(h.half ?? "");
      return { key, channel: await channel<FromPhone, FromPc>(key, join(salt, toBytes(h.salt)), "phone") };
    },
  };
}

/** The PC's answer. `find` says what it knows about a phone. */
export async function pcHello(hello: Bytes, find: (phone: string) => { key: Bytes } | { invite: Bytes } | undefined) {
  const h = unpack(hello);
  const known = h.phone ? find(h.phone) : undefined;
  if (!h.phone || !known || "invite" in known !== !!h.half) return;
  const salt = random(16);
  const half = "invite" in known ? await newHalf(known.invite, "pc") : undefined;
  const key = "key" in known ? known.key : await half!.finish(h.half!);
  return { phone: h.phone, key, send: pack({ v: 1, salt: toText(salt), half: half?.send }), channel: await channel<FromPc, FromPhone>(key, join(toBytes(h.salt), salt), "pc") };
}

/** Runs things one after another, in the order they came. */
export function inOrder() {
  let last: Promise<unknown> = Promise.resolve();
  return <T,>(what: () => Promise<T>): Promise<T> => {
    const now = last.then(what);
    last = now.catch(() => {});
    return now;
  };
}
