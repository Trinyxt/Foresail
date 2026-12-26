/** The phone's side of the connection. */
import { create } from "zustand";
import { inOrder, phoneHello, random, readLink, toBytes, toText, type ChatRow, type FromPc, type FromPhone, type PhoneChannel, type Slim } from "../lib/wire";

interface Pairing { room: string; phone: string; /** From the QR code, until the PC has answered. */ invite?: string; key?: string }
type List = Extract<FromPc, { t: "list" }>;
export interface OpenChat { id: string; items: Slim[]; earlier: boolean; queued: string[] }

interface State {
  link: "none" | "connecting" | "ready" | "away" | "removed";
  list: Omit<List, "t"> | null;
  /** By agent. Empty with a PC whose Foresail is too old to say. */
  models: Extract<FromPc, { t: "models" }>["agents"];
  chat: OpenChat | null;
  /** The chat that was open has been deleted. */
  gone: string | null;
}
export const usePhone = create<State>(() => ({ link: "none", list: null, models: {}, chat: null, gone: null }));

const PLACE = "foresail";
const read = (): Pairing | null => {
  try {
    return JSON.parse(localStorage.getItem(PLACE) ?? "null");
  } catch {
    return null;
  }
};
let pairing: Pairing | null = null;
const save = (p: Pairing) => localStorage.setItem(PLACE, JSON.stringify((pairing = p)));

let socket: WebSocket | undefined;
let channel: PhoneChannel | undefined;
let retry = 0;
let tries = 0;
let heardAt = 0;
let useInvite = false;
let open: { id: string | null; count?: number } = { id: null };
const waiting = new Map<string, { m: FromPhone; done: (id?: string) => void; failed: (e: Error) => void }>();
let sending = inOrder();

/** Something like "iPhone" or "Android phone", to tell phones apart on the PC. */
const name = () => (/iPhone|iPad/.exec(navigator.userAgent)?.[0] ?? (/Android/.test(navigator.userAgent) ? "Android phone" : /Windows|Macintosh|Linux/.test(navigator.userAgent) ? "Computer" : "Phone"));

export function begin() {
  const invite = readLink(location.href);
  // Out of the address bar, so it isn't kept in the history or shared by accident.
  if (location.hash) history.replaceState(null, "", location.pathname);
  // A new code opened in the tab that's showing this page already.
  addEventListener("hashchange", () => readLink(location.href) && location.reload());
  pairing = read();
  if (invite) save({ room: invite.room, phone: invite.phone, invite: toText(invite.key) });
  if (!pairing) return;
  dial();
  addEventListener("online", again);
  // Phones cut connections while the screen is off.
  document.addEventListener("visibilitychange", () => !document.hidden && again());
  setInterval(() => {
    if (document.hidden || socket?.readyState !== WebSocket.OPEN) return;
    if (Date.now() - heardAt > 45_000) return again();
    socket.send("ping");
  }, 20_000);
}

function again() {
  if (usePhone.getState().link === "removed") return;
  if (socket?.readyState === WebSocket.OPEN && Date.now() - heardAt < 30_000) return void socket.send("ping");
  tries = 0;
  dial();
}

function dial() {
  clearTimeout(retry);
  const old = socket;
  socket = undefined;
  old?.close();
  channel = undefined;
  usePhone.setState({ link: "connecting" });
  const ws = (socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/room/${pairing!.room}/phone`));
  ws.binaryType = "arraybuffer";
  let hello: Awaited<ReturnType<typeof phoneHello>> | undefined;
  let mine: PhoneChannel | undefined;
  const reading = inOrder();
  const lost = () => {
    if (socket !== ws) return;
    socket = undefined;
    channel = undefined;
    ws.close();
    usePhone.setState({ link: "connecting" });
    retry = window.setTimeout(dial, Math.min(15_000, 1000 * 2 ** tries++));
  };
  // Some networks leave a connection hanging without ever refusing it.
  setTimeout(() => ws.readyState === WebSocket.CONNECTING && lost(), 10_000);
  const refused = () => {
    if (socket !== ws) return;
    // The key may not have reached the PC before the connection broke. The QR code's still would.
    if (pairing!.key && pairing!.invite && !useInvite) return (useInvite = true), lost();
    socket = undefined;
    channel = undefined;
    ws.close();
    localStorage.removeItem(PLACE);
    usePhone.setState({ link: "removed", list: null, chat: null });
  };
  ws.onmessage = ({ data }) => {
    heardAt = Date.now();
    if (data === "turned away") return refused();
    reading(async () => {
      if (socket !== ws) return;
      if (data === "pc away") {
        channel = mine = hello = undefined;
        usePhone.setState({ link: "away" });
      } else if (data === "pc here") {
        channel = mine = undefined;
        const { phone, key, invite } = pairing!;
        hello = await phoneHello(phone, key && !useInvite ? { key: toBytes(key) } : { invite: toBytes(invite!) });
        ws.send(hello.send);
      } else if (typeof data !== "string" && hello && !mine) {
        const done = await hello.finish(new Uint8Array(data));
        mine = done.channel;
        if (pairing!.invite) save({ ...pairing!, key: toText(done.key) });
        channel = mine;
        sending = inOrder();
        tell({ t: "hi", name: name() });
        tell({ t: "open", ...open });
        for (const { m } of waiting.values()) tell(m);
      } else if (typeof data !== "string" && mine) heard(await mine.unlock(new Uint8Array(data)));
    }).catch((e) => (console.error(e), lost()));
  };
  ws.onclose = ({ code }) => (code === 4003 ? refused() : lost());
}

function tell(m: FromPhone) {
  const by = channel;
  const ws = socket;
  if (by && ws) sending(async () => {
    const bytes = await by.lock(m);
    if (ws.readyState === WebSocket.OPEN) ws.send(bytes);
  });
}

/** Asks the PC to do something. It's asked again if the connection breaks first, and the PC does it once. */
export function ask(m: { [T in Extract<FromPhone, { n: string }> as T["t"]]: Omit<T, "n"> }[Extract<FromPhone, { n: string }>["t"]]) {
  return new Promise<string | undefined>((done, failed) => {
    const n = toText(random(9));
    const whole = { ...m, n } as FromPhone;
    waiting.set(n, { m: whole, done, failed });
    tell(whole);
  });
}

export function openChat(id: string | null, count?: number) {
  open = { id, count };
  if (usePhone.getState().chat?.id !== id) usePhone.setState({ chat: null });
  usePhone.setState({ gone: null });
  tell({ t: "open", id, count });
}

function heard(m: FromPc) {
  // It knows this phone now, so what the QR code said isn't needed any more.
  if (pairing?.invite) save({ room: pairing.room, phone: pairing.phone, key: pairing.key });
  tries = 0;
  if (m.t === "list") {
    const { t: _, ...list } = m;
    usePhone.setState({ link: "ready", list });
  } else if (m.t === "models") usePhone.setState({ models: m.agents });
  else if (m.t === "chat") {
    if (m.id !== open.id) return;
    const now = usePhone.getState().chat;
    const by = new Map((now?.id === m.id ? now.items : []).map((i) => [i.id, i]));
    for (const i of m.set) by.set(i.id, i);
    for (const [id, more] of Object.entries(m.add)) by.set(id, { ...by.get(id)!, text: by.get(id)!.text + more });
    usePhone.setState({ chat: { id: m.id, items: m.order.flatMap((id) => by.get(id) ?? []), earlier: m.earlier, queued: m.queued } });
  } else if (m.t === "gone") usePhone.setState({ chat: null, gone: m.id });
  else {
    const asked = waiting.get(m.n);
    waiting.delete(m.n);
    if (m.error) asked?.failed(new Error(m.error));
    else asked?.done(m.id);
  }
}

export type { ChatRow };
