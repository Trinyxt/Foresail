import { describeTool } from "./adapters";
import { isAgy } from "./agy";
import { modelsOf } from "./catalog";
import { native } from "./native";
import { folderFor, go, uid, useStore } from "./store";
import type { Agent, Head, Item, Mode, Model, Thread } from "./types";

/** Apps that keep their chats on this computer. */
export type ImportFrom = "claude" | "codex" | "agy" | "droid";
/** Services that send a copy of theirs as a file. */
export type ExportFrom = "claude" | "chatgpt";

/** A chat that's on this computer. */
export interface DesktopChat {
  id: string;
  title: string;
  cwd: string;
  here: boolean;
  resumable: boolean;
  loose: boolean;
  at: number;
  archived: boolean;
  model: string;
  effort: string;
  mode: string;
}
export interface ImportEntry {
  kind: "user" | "text" | "thinking" | "tool" | "summary" | "helper";
  text?: string;
  input?: unknown;
  id?: string;
  output?: string;
  failed: boolean;
  pictures: number;
}
/** A chat from an export. */
export interface ExportChat {
  id: string;
  title: string;
  at: string | number;
  entries: ImportEntry[];
}

/** Everything is saved in one file, so a very long chat only brings the steps from its later part. */
const MAX_WORDS = 600_000;
const MAX_STEPS = 200_000;

/** What someone typed, without what Claude's apps wrap around it. */
function typed(text: string) {
  const command = /<command-name>\/?([^<]*)<\/command-name>/.exec(text)?.[1];
  if (command) return `/${command} ${/<command-args>([^<]*)<\/command-args>/.exec(text)?.[1] ?? ""}`.trim();
  if (/^\s*(<(local-command-stdout|local-command-stderr|local-command-caveat|task-notification|bash-stdout|bash-stderr)\b|\[Request interrupted by user)/.test(text)) return "";
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<\/?pasted_content[^>]*>/g, "")
    .trim();
}

export function toItems(entries: ImportEntry[], agentId: string, cwd: string): Item[] {
  let words = 0;
  let steps = 0;
  let dropped = false;
  const items: Item[] = [];
  for (const e of [...entries].reverse()) {
    const text = e.kind === "user" ? typed(e.text ?? "") : (e.text ?? "");
    if (e.kind === "user" || e.kind === "text") {
      const pictures = e.pictures ? `(${e.pictures === 1 ? "a picture" : `${e.pictures} pictures`})` : "";
      const full = [text, pictures].filter(Boolean).join("\n\n");
      if (!full) continue;
      if ((words += full.length) > MAX_WORDS) {
        dropped = true;
        break;
      }
      items.push(e.kind === "user" ? { id: uid(), kind: "user", text: full } : { id: uid(), kind: "text", text: full, agentId });
    } else if (e.kind === "summary") {
      items.push({ id: uid(), kind: "text", agentId, text: "The conversation so far was summarised here to free up space." });
    } else {
      // Bookkeeping of Claude Desktop's own, which means nothing here.
      if (e.kind === "tool" && /^(mcp__ccd_|ToolSearch$|TodoWrite$|Task(Create|Update|List|Get)$)/.test(text)) continue;
      const item: Item = e.kind === "thinking" ? { id: uid(), kind: "thinking", text } : { id: uid(), kind: "tool", ...describeTool(text, e.input, cwd), output: e.output, state: e.failed ? "failed" : "done" };
      if (item.kind === "tool") item.detail = item.detail.slice(0, 2000);
      if ((steps += JSON.stringify(item).length) > MAX_STEPS) dropped = true;
      else items.push(item);
    }
  }
  if (dropped) items.push({ id: uid(), kind: "text", agentId, text: "This chat is very long, so some of the earlier steps weren't copied." });
  return items.reverse();
}

/** The same model as before. Claude Code's list has short names for the newest ones, like "haiku" for Haiku 5.5. */
function modelFor(id: string, known: Model[]) {
  const plain = id.replace(/\[.*\]$/, "");
  if (known.some((m) => m.id === id)) return id;
  const name = plain.replace(/^claude-/, "").replace(/-\d{8}$/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replaceAll("-", " ");
  return known.find((m) => m.id && (m.id === plain || m.name.toLowerCase() === name))?.id ?? plain;
}

const MODES: Record<string, Mode> = { acceptEdits: "edits", auto: "auto", bypassPermissions: "full" };

/** The agent that can carry on chats from there. */
function agentFor(from: ImportFrom | ExportFrom) {
  const { agents } = useStore.getState();
  if (from === "claude") return claudeAgent(agents);
  if (from === "agy") return agents.find(isAgy);
  if (from === "droid") return agents.find((a) => /\bdroid(\.exe)?$/i.test(a.command)) ?? claudeAgent(agents) ?? agents[0];
  return agents.find((a) => a.driver === "codex" && !a.server) ?? agents.find((a) => a.driver === "codex");
}
const NAMES = { claude: "Claude", codex: "Codex", chatgpt: "Codex", agy: "Gemini", droid: "Factory Droid" };

/** The Claude that uses the person's own account, or failing that any that works the same way. */
export const claudeAgent = (agents: Agent[]) => agents.find((a) => a.driver === "claude" && !a.server) ?? agents.find((a) => a.driver === "claude");

export const imported = (threads: Head[]) => new Set(threads.map((t) => t.importedFrom).filter(Boolean));

function projectFor(path: string) {
  const { projects } = useStore.getState();
  const same = (p: string) => p.replaceAll("/", "\\").replace(/\\$/, "").toLowerCase();
  const existing = projects.find((p) => !p.folders && same(p.path) === same(path));
  const project = existing ?? { id: uid(), name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, path };
  if (!existing) useStore.setState({ projects: [...projects, project] });
  return project;
}

const base = (id: string, title: string, agentId: string): Omit<Thread, "projectId" | "cwd" | "items" | "updatedAt"> => ({
  id: uid(), importedFrom: id, title: title.slice(0, 120), titled: true, agentId, model: "", mode: useStore.getState().draft.mode, plan: false, sessions: {}, status: "idle", unread: false, settled: false, queue: [],
});

const ownFolder = (title: string, id: string) => native.chatFolder(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "chat"}-${id.slice(0, 4)}`);

async function fromDesktop(chat: DesktopChat, from: ImportFrom, agent: Agent): Promise<Thread> {
  const { entries, lastReply, spent } = await native.importSession(from, chat.id);
  const known = modelsOf(agent, useStore.getState().catalogs);
  const start = base(chat.id, chat.title, agent.id);
  // A separate copy of a project belongs with that project.
  const root = chat.cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, "");
  const rooted = !chat.loose && (chat.here || (await native.folderExists(root)));
  const project = rooted ? projectFor(root) : undefined;
  const cwd = chat.here ? chat.cwd : (project?.path ?? (await ownFolder(chat.title, start.id)));
  const droidAgent = from === "droid" && /\bdroid(\.exe)?$/i.test(agent.command);
  return {
    ...start,
    projectId: project?.id ?? "",
    folder: project && folderFor(project.id),
    cwd,
    model: agent.server || !chat.model || (from === "droid" && !droidAgent) ? "" : from === "claude" ? modelFor(chat.model, known) : chat.model,
    effort: from === "droid" && !droidAgent ? "" : chat.effort,
    mode: MODES[chat.mode] ?? (from === "claude" ? "ask" : start.mode),
    plan: chat.mode === "plan",
    settled: chat.archived,
    updatedAt: chat.at,
    items: toItems(entries, agent.id, chat.cwd),
    // Codex copies the whole conversation, so any word here will do.
    ...(from === "codex" && !agent.server && chat.resumable && { sessions: { [agent.id]: chat.id }, rewind: { [agent.id]: "end" }, ...(spent && { counted: { [chat.id]: spent } }) }),
    // Carries on from the last reply as a conversation of its own, so the one in Claude Desktop stays as it is.
    ...(from === "claude" && chat.resumable && lastReply && { sessions: { [agent.id]: chat.id }, rewind: { [agent.id]: lastReply } }),
  };
}

async function fromExport(chat: ExportChat, agent: Agent): Promise<Thread> {
  const start = base(chat.id, chat.title, agent.id);
  const cwd = await ownFolder(chat.title, start.id);
  return { ...start, projectId: "", cwd, updatedAt: +new Date(chat.at) || Date.now(), items: toItems(chat.entries, agent.id, cwd) };
}

/** Copies the chosen chats in. Says which ones couldn't be, and carries on with the rest. */
export async function importChats(chosen: { from: ImportFrom; chats: DesktopChat[] } | { from: ExportFrom; path: string; chats: ExportChat[] }, onProgress: (done: number) => void) {
  const agent = agentFor(chosen.from);
  if (!agent) throw new Error(`Add ${NAMES[chosen.from]} on the Agents page first.`);
  const made: Thread[] = [];
  const failed: string[] = [];
  const list = chosen.chats;
  const whole = "path" in chosen ? await native.importExportRead(chosen.path, chosen.from, list.map((c) => c.id)) : [];
  for (const [i, chat] of list.entries()) {
    try {
      const thread = "cwd" in chat ? await fromDesktop(chat, chosen.from as ImportFrom, agent) : await fromExport(whole.find((c) => c.id === chat.id)!, agent);
      if (!thread.items.length) throw new Error("There's nothing in it.");
      made.push(thread);
    } catch (e) {
      console.error(`Couldn't import ${chat.id}`, e);
      failed.push(`${chat.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
    onProgress(i + 1);
  }
  if (made.length) useStore.setState((s) => ({ threads: [...made, ...s.threads] }));
  if (made.length === 1 && !failed.length) {
    useStore.setState({ settingsOpen: false });
    go({ page: "thread", id: made[0].id });
  }
  return { made: made.length, failed };
}
