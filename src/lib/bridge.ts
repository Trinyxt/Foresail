/** Foresail's own tools, for the agents it starts. They speak MCP, one JSON message to a line. */
import { native } from "./native";
import { afarNote, AFAR, isAfar, stopAfar } from "./afar";
import { bossOf, patchItem, patchThread, addItem, threadById, uid, useStore } from "./store";
import { ASK, askNote, canAsk, dropAsked } from "./asking";
import { closePage, hasPageTools, LOOK, lookNote } from "./look";
import { bossNote, canKeep, hasChatTools, KEEP, TALK, talkNote } from "./talk";
import { pagesOf } from "./preview";
import { lentTo, READ_SKILL } from "./skills";
import type { Agent, Item, TeamRole, Thread } from "./types";

type Json = any;

/** The name agents know them by. */
export const OURS = "foresail";

/** Which agent is asking, and for which chat. */
export interface Caller {
  run: string;
  threadId: string;
  agent: Agent;
  role?: TeamRole;
  /** The model that answers, once it has. */
  model?: string;
}

/** What a tool has to say, and to show. */
export type Answer = string | { text: string; picture?: { data: string; type: string } };

export interface OwnTool {
  name: string;
  hint: string | (() => string);
  /** What it takes, as JSON schema. */
  takes: Record<string, Json>;
  needs?: string[];
  /** Changes nothing, so it's always fine. */
  reads?: boolean;
  /** Throws when it can't be done, with words the agent can use. `call` tells one request from another. */
  run(args: Json, by: Caller, call: string): Promise<Answer> | Answer;
}

const callers = new Map<string, Caller>();
let program: { command: string; flag: string } | undefined;

export async function connectBridge() {
  const found = await native.bridgeProgram();
  if (found) program = { command: found[0], flag: found[1] };
  await native.onBridge((call, run, line) => void hear(call, run, line));
}

/** How to start one of the person's tools so that an agent only gets the short version of it. Nothing outside the app. */
export const shortened = (args: string[]) => (program ? { command: program.command, args: ["--short-tools", ...args] } : undefined);

/** Planning needs no page. Chats without a folder only get to see one once there is one. */
const seesPages = (thread: Thread, role?: TeamRole) => hasPageTools() && role !== "plan" && (!!thread.projectId || !!useStore.getState().served[thread.id]?.length || pagesOf(thread.items).length > 0);

/** The tools one agent gets. */
export function toolsOf({ threadId, agent, role }: Pick<Caller, "threadId" | "agent" | "role">): OwnTool[] {
  const thread = threadById(threadId);
  if (!thread) return [];
  return [...(isAfar(thread.cwd) ? AFAR.filter((t) => t.reads || !(role ? role === "plan" : thread.plan) || agent.driver === "claude") : []), ...(isAfar(thread.cwd) && lentTo(agent).length ? [READ_SKILL] : []), ...(seesPages(thread, role) ? LOOK.filter((t) => t.reads || !(role ? role !== "code" : thread.plan)) : []), ...(!role && (hasChatTools() || bossOf(thread)) ? TALK.filter((t) => t.name !== KEEP || canKeep(thread)) : []), ...(canAsk(agent, role) ? [ASK] : [])];
}

/** What an agent has to know about where it is and what it can reach. */
export function noteFor({ threadId, agent, role }: Pick<Caller, "threadId" | "agent" | "role">) {
  const thread = threadById(threadId);
  if (!thread) return "";
  return [isAfar(thread.cwd) && afarNote(thread.cwd), seesPages(thread, role) && lookNote, !role && (thread.boss ? bossNote(canKeep(thread)) : (hasChatTools() || bossOf(thread)) && talkNote(!!threadById(thread.parentId ?? ""))), canAsk(agent, role) && askNote].filter(Boolean).join("\n\n");
}

/** Gives one run of an agent its tools. Nothing when there are none for it. */
export function openBridge(by: Caller) {
  if (!program || !toolsOf(by).length) return;
  callers.set(by.run, by);
  return { ...program, token: uid(), away: isAfar(threadById(by.threadId)?.cwd ?? "") };
}
export type BridgeWay = NonNullable<ReturnType<typeof openBridge>>;

/** Its run is over, so nothing it asked for matters any more. */
export function closeBridge(run: string) {
  const by = callers.get(run);
  if (!by) return;
  callers.delete(run);
  dropAsked(run, by.threadId);
  closePage(run);
  stopAfar(run);
  for (const [id, ask] of asks) if (ask.run === run) (asks.delete(id), ask.say(false));
}

const about = (t: OwnTool) => ({ name: t.name, description: typeof t.hint === "string" ? t.hint : t.hint(), inputSchema: { type: "object", properties: t.takes, required: t.needs ?? [] }, annotations: { readOnlyHint: !!t.reads, destructiveHint: false, openWorldHint: false } });

async function hear(call: number, run: string, line: string) {
  let m: Json;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  const by = callers.get(run);
  if (!by) return;
  if (m?.method === "notifications/cancelled") {
    dropAsked(run, by.threadId, `${call} ${m.params?.requestId}`);
    return stopAfar(run, `${call} ${m.params?.requestId}`);
  }
  if (m?.id === undefined || !m.method) return;
  const say = (more: Json) => native.bridgeAnswer(call, JSON.stringify({ jsonrpc: "2.0", id: m.id, ...more })).catch(() => {});
  switch (m.method) {
    case "initialize":
      return say({ result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: OURS, version: "1" } } });
    case "ping":
      return say({ result: {} });
    case "tools/list":
      return say({ result: { tools: toolsOf(by).map(about) } });
    case "tools/call": {
      const tool = toolsOf(by).find((t) => t.name === m.params?.name);
      if (!tool) return say({ error: { code: -32602, message: "There's no such tool." } });
      try {
        const args = m.params.arguments ?? {};
        const missing = tool.needs?.find((n) => (tool.takes[n].type === "string" ? typeof args[n] !== "string" : args[n] === undefined) || (typeof args[n] === "string" && !args[n].trim() && n !== "new_text" && n !== "content"));
        if (missing) throw new Error(`"${missing}" is missing.`);
        const answer = await allowed(tool, args, by, `${call} ${m.id}`);
        const { text, picture } = typeof answer === "string" ? { text: answer } : answer;
        return say({ result: { content: [{ type: "text", text }, ...(picture ? [{ type: "image", data: picture.data, mimeType: picture.type }] : [])] } });
      } catch (e) {
        return say({ result: { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true } });
      }
    }
    default:
      return say({ error: { code: -32601, message: "Not supported." } });
  }
}

/** Using a page can change things, so "Ask first" covers that too. */
async function allowed(tool: OwnTool, args: Json, by: Caller, call: string) {
  if ((tool.name === "use_page" || tool.name === KEEP) && !asksItself(by.agent) && threadById(by.threadId)?.mode === "ask") {
    const { label, detail } = describeOwn(tool.name, args);
    if (!(await mayI(by, tool.name, label, detail, args))) throw new Error("The user said no to this. Ask what they would prefer.");
  }
  return tool.run(args, by, call);
}

/* ---- Asking the person, for agents that can't ask by themselves ---- */

const asks = new Map<string, { run: string; say: (yes: boolean) => void }>();

export function mayI(by: Caller, tool: string, label: string, detail: string, input: unknown): Promise<boolean> {
  const id = uid();
  addItem(by.threadId, { id, kind: "ask", tool, label, detail, input, state: "open" });
  patchThread(by.threadId, () => ({ status: "waiting" }));
  return new Promise((say) => asks.set(id, { run: by.run, say }));
}

/** Answers one of those. False when it's the agent itself that asked. */
export function answerHere(threadId: string, id: string, yes: boolean) {
  const ask = asks.get(id);
  if (!ask) return false;
  asks.delete(id);
  patchItem(threadId, (i) => i.id === id, (i) => ({ ...i, state: yes ? "allowed" : "denied" }) as Item);
  patchThread(threadId, (t) => ({ status: t.items.some((i) => (i.kind === "ask" || i.kind === "question") && i.state === "open") ? "waiting" : "working" }));
  ask.say(yes);
  return true;
}

/** Whether an agent brings its own way of asking before it uses a tool. */
export const asksItself = (agent: Agent) => agent.driver === "claude";

/** What a tool did, in the words the chat uses. */
export function describeOwn(name: string, input: Json): { label: string; detail: string } {
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const chat = () => { const at = text(input?.chat); return useStore.getState().threads.find((t) => at.length > 3 && t.id.startsWith(at))?.title ?? at; };
  switch (name) {
    case "run_command": return { label: "Run", detail: text(input?.command) };
    case "read_file": return { label: "Read", detail: text(input?.path) };
    case "read_skill": return { label: "Read skill", detail: [text(input?.name), text(input?.file)].filter(Boolean).join(", ") };
    case "write_file": return { label: "Write", detail: text(input?.path) };
    case "edit_file": return { label: "Edit", detail: text(input?.path) };
    case "search_files": return { label: "Search", detail: text(input?.pattern) };
    case "see_page": return { label: "Look at the page", detail: [text(input?.url), text(input?.size)].filter(Boolean).join(", ") };
    case "use_page": return { label: "Try the page", detail: (Array.isArray(input?.steps) ? input.steps : []).map((s: Json) => [s?.do, s?.target, s?.text].filter((v) => v !== undefined && v !== "").join(" ")).join(", ") };
    case "list_chats": return { label: "List chats", detail: text(input?.search) };
    case "read_chat": return { label: "Read chat", detail: chat() };
    case "send_message": return { label: "Message chat", detail: chat() };
    case "start_subchat": return { label: "Start a subchat", detail: text(input?.title) };
    case "keep_work": return { label: "Bring in finished work", detail: chat() };
    case "ask_user": return { label: "Ask you something", detail: text(input?.questions?.[0]?.question) };
    case "stop_subchat": return { label: "Stop subchat", detail: chat() };
    default: return { label: name.replaceAll("_", " "), detail: "" };
  }
}
