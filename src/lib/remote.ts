/** Lets a paired phone read and answer chats. The agents stay here; the phone only sees what's sent to it. */
import { stuckText } from "./stuck";
import { create } from "zustand";
import { answerAsk, answerQuestion, stopHelper } from "./adapters";
import { AUTO } from "./auto";
import { modelsOf, problemWith, readyAt } from "./catalog";
import { findHelper } from "./helpers";
import { native } from "./native";
import { decidePlan, runOf, send, shellOf, startThreads, stop } from "./runner";
import { patchThread, sortThreads, threadById, useStore } from "./store";
import type { Agent, Catalog, Item } from "./types";
import { inOrder, linkFor, pcHello, random, toBytes, toText, type FromPc, type FromPhone, type ModelRow, type PcChannel, type Slim } from "./wire";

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
    if (sessions.size && (now.threads !== before.threads || now.agents !== before.agents || now.projects !== before.projects || now.found !== before.found || now.catalogs !== before.catalogs || now.draft !== before.draft)) soon();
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
    const session: Session = { phone, key, channel, known: false, sending: inOrder(), open: null, count: SOME, list: "", models: "", order: "", queued: "", had: new Map() };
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
    s.had.clear();
    if (m.id) patchThread(m.id, () => ({ unread: false }));
    return push();
  }
  const key = `${s.phone} ${m.n}`;
  if (!results.has(key)) {
    results.set(key, carryOut(m).then((id) => ({ t: "done" as const, n: m.n, ...(id && { id }) }), (e) => ({ t: "done" as const, n: m.n, error: e instanceof Error ? e.message : String(e) })));
    if (results.size > 300) results.delete(results.keys().next().value!);
  }
  results.get(key)!.then((r) => tell(slot, s, r));
}

/** Does what the phone asked. Resolves with the new chat, if there is one. */
async function carryOut(m: Extract<FromPhone, { n: string }>): Promise<string | void> {
  if (m.t === "send" || m.t === "new") {
    const text = String(m.text).trim();
    if (!text) throw new Error("There's nothing to send.");
    if (shellOf(text)) throw new Error("Terminal commands only work on the PC.");
    if (m.t === "new") {
      const { agents, projects, catalogs, draft } = useStore.getState();
      const agent = agents.find((a) => a.id === m.agentId);
      if (!agent || problemWith(agent, readyAt(useStore.getState(), projects.find((p) => p.id === m.projectId)?.path))) throw new Error("That agent isn't ready on the PC.");
      if (m.projectId && !projects.some((p) => p.id === m.projectId)) throw new Error("That project isn't in Foresail any more.");
      const model = m.model ?? draft.models[agent.id] ?? "";
      if (!offered(agent, catalogs, draft.models[agent.id]).some((o) => o.id === model)) throw new Error("That model isn't offered any more. Pick another.");
      const [id] = await startThreads(text, [], { models: { [agent.id]: model }, projectId: m.projectId, agentIds: [agent.id], team: false, worktree: false, plan: false });
      return id;
    }
  }
  const thread = threadById(m.id);
  if (!thread) throw new Error("This chat has been deleted.");
  if (m.t === "send") return send(thread.id, m.text.trim());
  if (m.t === "stop") return stop(thread.id);
  const item = thread.items.find((i) => i.id === m.item);
  const run = runOf(thread.id);
  if (m.t === "stopHelper") {
    const helper = findHelper(thread.id, (h) => h.id === m.item);
    if (!run || helper?.state !== "running" || !helper.taskId) throw new Error("This subagent has finished already.");
    return stopHelper(run, helper);
  }
  if (!run || !item || !("state" in item) || item.state !== "open") throw new Error("This has been answered already, or the agent has stopped.");
  if (m.t === "answer" && item.kind === "ask") {
    if (item.tool !== "TeamPlan") await answerAsk(run, thread.id, item, m.allow === true);
    else if (!decidePlan(thread.id, m.allow === true)) throw new Error("This task has already ended.");
  } else if (m.t === "reply" && item.kind === "question") await answerQuestion(run, thread.id, item, Object.fromEntries(Object.entries(m.answers).map(([q, a]) => [q, String(a)])));
}

/* ---- What the phone sees ---- */

/** The models to pick from, always with the usual one. */
function offered(agent: Agent, catalogs: Record<string, Catalog>, usual = ""): ModelRow[] {
  const all = modelsOf(agent, catalogs).slice(0, 600).map(({ id, name, group, older }) => ({ id, name, group, older }));
  return all.some((m) => m.id === usual) ? all : [{ id: usual, name: usual === AUTO ? "Automatic" : usual || "Default" }, ...all];
}

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);
const CHECKED = { running: "Running the checks", done: "Checks passed", failed: "Checks failed", stopped: "Checks not finished" };
const slimmed = new WeakMap<Item, Slim | null>();
/** Steps of a subagent that are sent, counted from its last one. */
const STEPS = 30;
/** Only what's shown. Keys, sessions, snapshots and what tools printed stay here. */
function slim(i: Item, depth = 0): Slim | null {
  const { id } = i;
  switch (i.kind) {
    case "user": return { id, kind: i.kind, text: cut(i.from ? `From "${i.from.title}":\n\n${i.text}` : i.aside ? `From the side chat:\n\n${i.text}` : i.text, 20_000), ...(i.files && { files: i.files.map((f) => f.name) }) };
    case "text": return { id, kind: i.kind, text: cut(i.text, 40_000), agentId: i.agentId, live: i.live };
    case "tool": return { id, kind: i.kind, label: i.label, detail: cut(i.detail, 300), state: i.state };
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
    case "end": return { id, kind: i.kind, seconds: i.seconds, stopped: i.stopped };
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
  const { threads, agents, projects, found, keys, draft, catalogs } = useStore.getState();
  const list: FromPc = {
    t: "list",
    chats: sortThreads(threads).open.slice(0, 300).map((t) => ({ id: t.id, title: cut(t.title, 120), agentId: t.agentId, project: projects.find((p) => p.id === t.projectId)?.name ?? "", status: t.status, unread: t.unread, pinned: t.pinned, updatedAt: t.updatedAt, startedAt: t.startedAt })),
    agents: agents.map((a) => ({ id: a.id, name: a.name, color: a.color, ready: !!found[a.command] && !problemWith(a, { found, keys }) })),
    projects: projects.map(({ id, name }) => ({ id, name })),
    usual: { agentId: draft.agentIds[0] ?? "", projectId: draft.projectId ?? "", mode: draft.mode },
  };
  const asText = JSON.stringify(list);
  const models: FromPc = { t: "models", agents: Object.fromEntries(agents.map((a) => [a.id, { usual: draft.models[a.id] ?? "", models: offered(a, catalogs, draft.models[a.id]) }])) };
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
      if (had?.kind === "text" && i.kind === "text" && had.live && i.live && i.text.startsWith(had.text)) add[i.id] = i.text.slice(had.text.length);
      else set.push(i);
    }
    const order = shown.map((i) => i.id);
    const queued = thread.queue.map((q) => cut(q.display ?? q.text, 500));
    const places = `${order.join()} ${earlier}`;
    if (!set.length && !Object.keys(add).length && s.order === places && s.queued === JSON.stringify(queued)) continue;
    s.had = new Map(shown.map((i) => [i.id, i]));
    s.order = places;
    s.queued = JSON.stringify(queued);
    tell(slot, s, { t: "chat", id: thread.id, order, set, add, earlier, queued });
  }
}
