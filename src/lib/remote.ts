/** Lets a paired phone read and answer chats. The agents stay here; the phone only sees what's sent to it. */
import { stuckText } from "./stuck";
import { create } from "zustand";
import { problemWith } from "./catalog";
import { native } from "./native";
import { patchThread, sortThreads, threadById, useStore } from "./store";
import { carryOut } from "./remoteDo";
import { about, cut, offered, READS, rowOf, read } from "./remoteLook";
import { canSendNow } from "./runner";
import { totalOf } from "./usage";
import { visibleFolders } from "./folders";
import type { Item } from "./types";
import { inOrder, linkFor, pcHello, random, toBytes, toText, type FromPc, type PcChannel, type Slim } from "./wire";

/** Where the relay is. Without one, remote control isn't offered. */
export const RELAY: string = (import.meta.env?.VITE_RELAY ?? "").replace(/\/$/, "");

interface Phone { id: string; name: string; key: string; added: number }
/** Kept by Windows, next to people's API keys. */
interface Secret { on: boolean; room: string; token: string; phones: Phone[] }

interface Remote {
  on: boolean;
  state: "off" | "connecting" | "connected" | "elsewhere";
  phones: { id: string; name: string; added: number; here: boolean }[];
  /** The link in the QR code that's showing, and when it stops working. */
  invite: { link: string; until: number } | null;
}
export const useRemote = create<Remote>(() => ({ on: false, state: "off", phones: [], invite: null }));

const PHONES = 8;
const INVITE = 5 * 60_000;
const WAITS = [1000, 2000, 5000, 15_000, 30_000];
/** Items sent at first. The phone asks for earlier ones. */
const SOME = 60;

let secret: Secret | undefined;
let invite: { id: string; key: Uint8Array<ArrayBuffer>; until: number } | undefined;
let socket: WebSocket | undefined;
let tries = 0;
let retry = 0;
let answered = true;

interface Session {
  phone: string;
  key: Uint8Array<ArrayBuffer>;
  channel: PcChannel;
  /** It has shown it has the key. Until then nothing is sent to it. */
  known: boolean;
  sending: ReturnType<typeof inOrder>;
  open: string | null;
  count: number;
  list: string;
  models: string;
  order: string;
  queued: string;
  about: string;
  had: Map<string, Slim>;
}
const sessions = new Map<number, Session>();
const reading = new Map<number, ReturnType<typeof inOrder>>();
/** What came of each request, in case the phone asks again after losing its connection. */
const results = new Map<string, Promise<FromPc & { t: "done" }>>();

const show = () => useRemote.setState({ phones: (secret?.phones ?? []).map(({ id, name, added }) => ({ id, name, added, here: [...sessions.values()].some((s) => s.known && s.phone === id) })) });
const keep = () => native.saveRemote(secret ? JSON.stringify(secret) : null);

export async function connectRemote() {
  if (!RELAY) return;
  try {
    const saved = await native.loadRemote();
    if (saved) secret = JSON.parse(saved);
  } catch (e) {
    console.error("Couldn't read the paired phones", e);
  }
  useStore.subscribe((now, before) => {
    if (sessions.size && (now.threads !== before.threads || now.agents !== before.agents || now.projects !== before.projects || now.found !== before.found || now.catalogs !== before.catalogs || now.draft !== before.draft || now.limits !== before.limits || now.folders !== before.folders)) soon();
  });
  addEventListener("online", () => secret?.on && !socket && dial());
  setInterval(() => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    // Nothing came back since last time, so the connection is dead without having said so.
    if (!answered) return hangUp(true);
    answered = false;
    socket.send("ping");
  }, 25_000);
  show();
  if (secret?.on) (useRemote.setState({ on: true }), dial());
}

export async function setRemote(on: boolean) {
  secret = { room: toText(random(16)), token: toText(random(32)), phones: [], ...secret, on };
  await keep();
  useRemote.setState({ on });
  tries = 0;
  if (on) dial();
  else (endInvite(), hangUp(false), useRemote.setState({ state: "off" }));
}

/** Makes a new QR code. It works once, for one phone. */
export function startInvite() {
  if (!secret) return;
  if (secret.phones.length >= PHONES) throw new Error("Remove a phone first. Eight is the most.");
  invite = { id: toText(random(9)), key: random(32), until: Date.now() + INVITE };
  useRemote.setState({ invite: { link: linkFor(RELAY, { room: secret.room, phone: invite.id, key: invite.key }), until: invite.until } });
}
export function endInvite() {
  invite = undefined;
  useRemote.setState({ invite: null });
}

export async function removePhone(id: string) {
  if (!secret) return;
  secret = { ...secret, phones: secret.phones.filter((p) => p.id !== id) };
  for (const [slot, s] of sessions) if (s.phone === id) drop(slot);
  show();
  await keep();
}

/* ---- The connection ---- */

function dial() {
  clearTimeout(retry);
  if (!secret?.on || socket) return;
  useRemote.setState({ state: "connecting" });
  const ws = (socket = new WebSocket(`${RELAY.replace(/^http/, "ws")}/room/${secret.room}/pc`, ["foresail", secret.token]));
  ws.binaryType = "arraybuffer";
  ws.onopen = () => {
    tries = 0;
    answered = true;
    useRemote.setState({ state: "connected" });
  };
  ws.onmessage = ({ data }) => {
    answered = true;
    if (typeof data === "string") {
      const [, slot] = /^(?:left|came) (\d)$/.exec(data) ?? [];
      if (slot) forget(Number(slot));
      return;
    }
    const all = new Uint8Array(data as ArrayBuffer);
    const slot = all[0];
    if (!reading.has(slot)) reading.set(slot, inOrder());
    reading.get(slot)!(() => heard(slot, all.slice(1))).catch(() => drop(slot));
  };
  ws.onclose = ({ code }) => {
    if (socket !== ws) return;
    hangUp(code !== 4001);
    if (code === 4001) useRemote.setState({ state: "elsewhere" });
  };
}

function hangUp(again: boolean) {
  const ws = socket;
  socket = undefined;
  ws?.close();
  sessions.clear();
  reading.clear();
  show();
  if (!again || !secret?.on) return;
  useRemote.setState({ state: "connecting" });
  retry = window.setTimeout(dial, WAITS[Math.min(tries++, WAITS.length - 1)]);
}

const forget = (slot: number) => (sessions.delete(slot), reading.delete(slot), show());
function drop(slot: number) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(`drop ${slot}`);
  forget(slot);
}

function post(slot: number, bytes: Uint8Array<ArrayBuffer>) {
  const all = new Uint8Array(bytes.length + 1);
  all[0] = slot;
  all.set(bytes, 1);
  if (socket?.readyState === WebSocket.OPEN) socket.send(all);
}

/** Locked in the order they're sent, since each has its own number. */
const tell = (slot: number, s: Session, m: FromPc) => s.sending(async () => {
  // The relay hangs up on anything bigger.
  if (m.t === "done" && m.data && new Blob([JSON.stringify(m)]).size > 950_000) m = { t: "done", n: m.n, error: "That's too big to send to the phone. Look at it on the PC." };
  const bytes = await s.channel.lock(m);
  if (sessions.get(slot) === s) post(slot, bytes);
});

async function heard(slot: number, bytes: Uint8Array<ArrayBuffer>) {
  const s = sessions.get(slot);
  if (!s) {
    // Left over from before this connection. The phone says hello again by itself.
    if (bytes[0] !== 123) return;
    const at = socket;
    const answer = await pcHello(bytes, (id) => {
      const phone = secret?.phones.find((p) => p.id === id);
      if (phone) return { key: toBytes(phone.key) };
      if (invite?.id === id && Date.now() < invite.until) return { invite: invite.key };
    });
    if (at !== socket) return;
    if (!answer) return drop(slot);
    const { phone, key, channel, send: hello } = answer;
    const session: Session = { phone, key, channel, known: false, sending: inOrder(), open: null, count: SOME, list: "", models: "", order: "", queued: "", about: "", had: new Map() };
    sessions.set(slot, session);
    post(slot, hello);
    setTimeout(() => !session.known && sessions.get(slot) === session && drop(slot), 10_000);
    return;
  }
  // Anything that wasn't locked with the right key stops here.
  const m = await s.channel.unlock(bytes);
  if (!s.known) {
    if (m.t !== "hi" || !secret) return drop(slot);
    if (!secret.phones.some((p) => p.id === s.phone)) {
      // Used up by another phone while this one was still saying hello.
      if (invite?.id !== s.phone) return drop(slot);
      endInvite();
      secret = { ...secret, phones: [...secret.phones, { id: s.phone, name: String(m.name).slice(0, 40) || "Phone", key: toText(s.key), added: Date.now() }] };
      await keep();
    }
    s.known = true;
    show();
    return push();
  }
  if (m.t === "hi") return;
  if (m.t === "open") {
    // It may have finished while it was being read there.
    if (s.open && s.open !== m.id && threadById(s.open)) patchThread(s.open, () => ({ unread: false }));
    s.open = m.id;
    s.count = Math.min(Math.max(m.count ?? SOME, SOME), 2000);
    s.order = "";
    s.about = "";
    s.had.clear();
    if (m.id) patchThread(m.id, () => ({ unread: false }));
    return push();
  }
  // Looking changes nothing, so it's simply done again. What was found can be big, so it isn't kept.
  if (READS.has(m.t)) {
    const { n } = m;
    return void read(m).then((data) => tell(slot, s, { t: "done", n, data }), (e) => tell(slot, s, { t: "done", n, error: e instanceof Error ? e.message : String(e) }));
  }
  const key = `${s.phone} ${m.n}`;
  if (!results.has(key)) {
    results.set(key, carryOut(m).then((id) => ({ t: "done" as const, n: m.n, ...(id && { id }) }), (e) => ({ t: "done" as const, n: m.n, error: e instanceof Error ? e.message : String(e) })));
    if (results.size > 300) results.delete(results.keys().next().value!);
  }
  results.get(key)!.then((r) => tell(slot, s, r));
}

/* ---- What the phone sees ---- */

const CHECKED = { running: "Running the checks", done: "Checks passed", failed: "Checks failed", stopped: "Checks not finished" };
const slimmed = new WeakMap<Item, Slim | null>();
/** Steps of a subagent that are sent, counted from its last one. */
const STEPS = 30;
/** Only what's shown. Keys, sessions and snapshots stay here, and what tools printed is only sent when it's opened. */
function slim(i: Item, depth = 0): Slim | null {
  const { id } = i;
  switch (i.kind) {
    case "user": {
      // A page from before notes had a look of their own shows all of it.
      const said = i.from ? `From "${i.from.title}":\n\n` : i.aside ? "From the side chat:\n\n" : "";
      return { id, kind: i.kind, text: cut(said + i.text, 20_000), ...(said && { note: i.from ? `${i.from.report ? "Reply from" : "From"} ${i.from.title}` : "From the side chat", skip: said.length }), ...(i.files && { files: i.files.map((f) => f.name), shots: i.files.flatMap((f, n) => (f.image ? [n] : [])) }) };
    }
    case "thinking": return { id, kind: i.kind, text: cut(i.text, 20_000), live: i.live };
    case "aside": return { id, kind: i.kind, question: cut(i.question, 4000), answer: cut(i.answer ?? "", 20_000), state: i.state, sent: !!i.sent };
    case "text": return { id, kind: i.kind, text: cut(i.text, 40_000), agentId: i.agentId, live: i.live };
    case "tool": return { id, kind: i.kind, label: i.label, detail: cut(i.detail, 300), state: i.state, ...((i.output || i.detail.length > 300) && { more: true }), ...(i.picture && { picture: true }) };
    case "helper": {
      const most = depth ? 6 : STEPS;
      const steps = depth > 2 ? [] : i.steps.slice(-most).flatMap((s) => slim(s.kind === "text" ? { ...s, text: cut(s.text, 4000) } : s, depth + 1) ?? []);
      return { id, kind: i.kind, task: cut(i.task, 200), type: i.type, state: i.state, startedAt: i.startedAt, seconds: i.seconds, stoppable: !!i.taskId, steps, before: Math.max(0, i.steps.length - most), ...(i.reply && { reply: cut(i.reply, 4000) }) };
    }
    case "ask": return { id, kind: i.kind, helper: i.helper, tool: i.tool, label: i.label, detail: cut(i.detail, 12_000), state: i.state };
    case "question": return { id, kind: i.kind, questions: i.input.questions ?? [], state: i.state, answers: i.answers };
    case "stuck": return { id, kind: "text", text: stuckText(i), agentId: "" };
    case "review": return { id, kind: "text", text: `**Second opinion from ${i.model}**\n\n${i.state === "running" ? "Looking at the changes." : i.state === "stopped" ? "Stopped." : cut(i.text, 20_000)}`, agentId: i.agentId };
    case "error": return { id, kind: i.kind, text: cut(i.text, 4000) };
    case "step": return { id, kind: i.kind, role: i.role, model: i.model, fixing: i.fixing, answered: i.answered, state: i.state, verdict: i.verdict };
    case "shell": return { id, kind: i.kind, command: i.check ? `${CHECKED[i.state]}: ${cut(i.command, 500)}` : cut(i.command, 500), output: i.check && i.state === "done" ? "" : i.output.slice(-2000), state: i.state };
    case "undo": return { id, kind: i.kind, redo: i.redo, files: i.files.length };
    case "kept": return { id, kind: i.kind, project: i.project, files: i.files.length };
    case "end": return { id, kind: i.kind, seconds: i.seconds, stopped: i.stopped, capped: i.capped, ...(i.tokens && { tokens: totalOf(i.tokens) }) };
    default: return null;
  }
}

/** The end of a conversation, kept under what fits in one message. */
function tail(items: Item[], count: number) {
  const shown: Slim[] = [];
  let size = 0;
  let at = items.length - 1;
  for (; at >= 0 && shown.length < count; at--) {
    const item = items[at];
    if (!slimmed.has(item)) slimmed.set(item, slim(item));
    const s = slimmed.get(item);
    if (!s) continue;
    size += JSON.stringify(s).length;
    if (size > 300_000 && shown.length) break;
    shown.unshift(s);
  }
  return { shown, earlier: at >= 0 && size <= 300_000 };
}

let waiting = 0;
let pushed = 0;
/** At most a few times a second, however fast text comes in. */
function soon() {
  if (waiting) return;
  const wait = 250 - (Date.now() - pushed);
  if (wait <= 0) push();
  else waiting = window.setTimeout(push, wait);
}

function push() {
  clearTimeout(waiting);
  waiting = 0;
  pushed = Date.now();
  if (![...sessions.values()].some((s) => s.known)) return;
  const { threads, agents, projects, found, keys, draft, catalogs, folders, limits } = useStore.getState();
  const list: FromPc = {
    t: "list",
    chats: sortThreads(threads).open.slice(0, 300).map((t) => rowOf(t, projects)),
    can: 2,
    folders: visibleFolders(threads, folders).map(({ id, name }) => ({ id, name })),
    usage: agents.flatMap((a) => (limits[a.id]?.length ? [{ agentId: a.id, limits: limits[a.id] }] : [])),
    agents: agents.map((a) => ({ id: a.id, name: a.name, color: a.color, ready: !!found[a.command] && !problemWith(a, { found, keys }) })),
    projects: projects.map(({ id, name }) => ({ id, name })),
    usual: { agentId: draft.agentIds[0] ?? "", projectId: draft.projectId ?? "", mode: draft.mode },
  };
  const asText = JSON.stringify(list);
  const models: FromPc = { t: "models", agents: Object.fromEntries(agents.map((a) => [a.id, { usual: draft.models[a.id] ?? "", effort: draft.efforts[a.id] ?? "", models: offered(a, catalogs, draft.models[a.id]) }])) };
  const modelsText = JSON.stringify(models);
  for (const [slot, s] of sessions) {
    if (!s.known) continue;
    if (s.models !== modelsText) (s.models = modelsText), tell(slot, s, models);
    if (s.list !== asText) (s.list = asText), tell(slot, s, list);
    if (!s.open) continue;
    const thread = threads.find((t) => t.id === s.open);
    if (!thread) {
      tell(slot, s, { t: "gone", id: s.open });
      s.open = null;
      continue;
    }
    const { shown, earlier } = tail(thread.items, s.count);
    const set: Slim[] = [];
    const add: Record<string, string> = {};
    for (const i of shown) {
      const had = s.had.get(i.id);
      if (had === i) continue;
      // Text that's being written only grows, so only the new part goes.
      if (had && had.kind === i.kind && (i.kind === "text" || i.kind === "thinking") && had.live && i.live && i.text.startsWith(had.text)) add[i.id] = i.text.slice(had.text.length);
      else set.push(i);
    }
    const order = shown.map((i) => i.id);
    const queued = thread.queue.map((q) => cut(q.display ?? q.text, 500));
    const now = thread.queue.map((q) => canSendNow(thread.id, q));
    const how = about(thread);
    const [waits, setUp] = [JSON.stringify([queued, now]), JSON.stringify(how)];
    const places = `${order.join()} ${earlier}`;
    if (!set.length && !Object.keys(add).length && s.order === places && s.queued === waits && s.about === setUp) continue;
    s.had = new Map(shown.map((i) => [i.id, i]));
    s.order = places;
    s.queued = waits;
    s.about = setUp;
    tell(slot, s, { t: "chat", id: thread.id, order, set, add, earlier, queued, now, about: how });
  }
}
