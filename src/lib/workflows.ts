import { native } from "./native";
import { placeName } from "./places";
import { expand } from "./prompts";
import { runOf, send, sendTyped, stopGoal } from "./runner";
import { addItem, closeOpenItems, folderFor, go, patchThread, threadById, uid, useStore } from "./store";
import { endTerminal } from "./terminals";
import type { Attachment, Project, Thread } from "./types";
import { count } from "./usage";

const loops = new Map<string, number>();

export const note = (threadId: string, text: string) => addItem(threadId, { id: uid(), kind: "text", text, agentId: threadById(threadId)?.agentId ?? "" });

/** Sends a command that's really a longer message. */
export function sendCommand(threadId: string, text: string) {
  const message = expand(text, useStore.getState().settings.goalMaxRounds);
  if (message) sendTyped(threadId, message.text, [], message);
}

/** Has the agent sum the chat up, and carry on with only that in mind. */
export function shrink(threadId: string) {
  const { agents } = useStore.getState();
  const agent = agents.find((a) => a.id === threadById(threadId)?.agentId);
  patchThread(threadId, () => ({ longIsFine: undefined }));
  if (agent?.driver === "claude") sendTyped(threadId, "/compact");
  else sendCommand(threadId, "/compact");
}

/** Milliseconds in something like "30s", "5m" or "1h". */
function every(raw: string) {
  const [, n, unit] = /^(\d+)(s|m|h)$/i.exec(raw) ?? [];
  const ms = Number(n) * { s: 1_000, m: 60_000, h: 3_600_000 }[(unit ?? "s").toLowerCase() as "s" | "m" | "h"];
  // Timers can't wait longer than this, and would go off all the time instead.
  return ms > 0 && ms < 2 ** 31 ? ms : 0;
}

function stopLoop(threadId: string) {
  clearInterval(loops.get(threadId));
  return loops.delete(threadId);
}

/** Sends the same message over and over, such as "/loop 5m check the build". */
export function runLoop(threadId: string, rest: string) {
  const [first = "", ...words] = rest.trim().split(/\s+/);
  if (/^(stop|off)?$/i.test(first)) return note(threadId, stopLoop(threadId) ? "The loop has stopped." : "No loop is running in this chat. Start one with something like `/loop 5m check the build`.");
  const ms = every(first);
  const prompt = rest.trim().slice(first.length).trim();
  if (!ms || !words.length) return note(threadId, "Say how often, then what to send: `/loop 5m check the build`. Use s, m or h.");
  stopLoop(threadId);
  loops.set(
    threadId,
    window.setInterval(() => {
      if (!threadById(threadId)) return void stopLoop(threadId);
      // Still busy with the last one, or waiting for a limit to reset, so this one is skipped instead of piling up.
      if (!runOf(threadId) && !threadById(threadId)!.limited) send(threadId, prompt);
    }, ms),
  );
  note(threadId, `This will be sent every ${first}: ${prompt}\n\nType \`/loop stop\` to end it. It also ends when Foresail closes.`);
}

/** The number in something like "200k" or "1.5M". Nothing when it isn't one. */
export function tokensIn(text: string) {
  const [, n, unit] = /^([\d.]+)\s*([km]?)$/i.exec(text.trim().replace(/,(?=\d{3})/g, "")) ?? [];
  const most = Math.round(Number(n) * ({ k: 1_000, m: 1_000_000 }[unit?.toLowerCase()] ?? 1));
  return most > 0 && most <= 1e12 ? most : undefined;
}

export const setBudget = (threadId: string, budget: number | undefined) => patchThread(threadId, (t) => ({ budget, ...(!t.capped?.goal && { capped: undefined }) }));

/** Sets how many tokens a chat may use, such as "/limit 2M". */
export function runLimit(threadId: string, rest: string) {
  const { budget } = threadById(threadId) ?? {};
  if (!rest.trim()) return note(threadId, budget ? `This chat stops and asks you at ${count(budget)} tokens. Change that with \`/limit 2M\`, or type \`/limit off\`.` : "This chat has no token limit. Set one with something like `/limit 2M`, and it stops and asks you when it gets there.");
  if (/^(off|none|no)$/i.test(rest.trim())) return setBudget(threadId, undefined), note(threadId, "This chat has no token limit any more.");
  const most = tokensIn(rest);
  if (!most) return note(threadId, "Say how many tokens, like `/limit 500k` or `/limit 2M`. `/limit off` takes it away.");
  setBudget(threadId, most);
  note(threadId, `This chat stops and asks you at ${count(most)} tokens, counted like the number at the top.`);
}

export function runGoal(threadId: string, rest: string) {
  if (!/^(stop|off)?$/i.test(rest.trim())) return sendCommand(threadId, `/goal ${rest}`);
  note(threadId, stopGoal(threadId) ? "The goal is off. The agent stops after this reply." : "No goal is running in this chat. Start one with `/goal` and what you want done.");
}

export function runPlan(threadId: string, rest: string) {
  patchThread(threadId, () => ({ plan: true }));
  if (rest.trim()) send(threadId, rest.trim());
}

/** A new chat that carries on from here, leaving this one as it is. */
export function forkThread(threadId: string, title: string) {
  const thread = threadById(threadId);
  if (!thread) return;
  // Sessions carry on from their last reply as ones of their own. Those that can't are told the conversation instead.
  const at = thread.at ?? {};
  const sessions = Object.fromEntries(Object.entries(thread.sessions).filter(([agent]) => at[agent]));
  const id = uid();
  const copy: Thread = {
    ...thread, id, title: title.trim() || `${thread.title} (fork)`.slice(0, 80), titled: true, group: undefined, importedFrom: undefined, pinned: false, settled: false,
    sessions, at, rewind: at, used: undefined, counted: undefined, filled: undefined, longIsFine: undefined, queue: [], held: undefined, owes: undefined, limited: undefined, capped: undefined, status: "idle", unread: false, startedAt: undefined, updatedAt: Date.now(),
    items: closeOpenItems(thread.items).filter((i) => i.kind !== "aside" && !(i.kind === "review" && i.state === "running")),
  };
  useStore.setState((s) => ({ threads: [copy, ...s.threads] }));
  go({ page: "thread", id });
}

/** Has a chat work somewhere else from now on, on this computer or another. Files stay where they are. */
export async function moveChat(threadId: string, project: Project) {
  const busy = () => ["working", "waiting"].includes(threadById(threadId)?.status ?? "") || !!runOf(threadId);
  const from = threadById(threadId)?.cwd;
  if (!from || from === project.path) return;
  const stopped = "Wait until the agent is done, or stop it, then move the chat.";
  if (busy()) throw new Error(stopped);
  const repo = await native.repo(project.path);
  // It may have been sent something while that was looked up.
  if (busy()) throw new Error(stopped);
  endTerminal(threadId);
  useStore.setState((s) => {
    const { [threadId]: _, ...previews } = s.previews;
    const { [threadId]: __, ...served } = s.served;
    return { previews, served };
  });
  // Attached files were copied to the last computer, so they're sent again where they're needed.
  const here = (files?: Attachment[]) => files?.map(({ there: _, ...f }) => f);
  const folder = folderFor(project.id);
  patchThread(threadId, (t) => ({
    cwd: project.path, projectId: project.id, branch: repo?.branch, parts: undefined, toldFolders: undefined, folder, movedFrom: placeName(from),
    // Agents keep their memory of a chat on the computer it was on, so they're told the conversation instead.
    sessions: {}, at: undefined, rewind: undefined, counted: undefined, filled: undefined, longIsFine: undefined, briefed: undefined, unready: undefined,
    items: t.items.map((i) => (i.kind === "user" && i.files ? { ...i, files: here(i.files) } : i)),
    queue: t.queue.map((q) => ({ ...q, files: here(q.files) })),
  }));
}

/** The conversation as Markdown. */
export function asMarkdown(thread: Thread) {
  const name = useStore.getState().agents.find((a) => a.id === thread.agentId)?.name ?? "Agent";
  const fence = (text: string) => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  const parts = thread.items.flatMap((i) => {
    if (i.kind === "user") return [`## You\n\n${[i.text, ...(i.files ?? []).map((f) => `Attached: ${f.name}`)].filter(Boolean).join("\n\n")}`];
    if (i.kind === "text") return [`## ${name}\n\n${i.text}`];
    if (i.kind === "review") return i.state === "done" ? [`## Second opinion from ${i.model}\n\n${i.text}`] : [];
    if (i.kind === "shell") return [`## You ran a command\n\n${fence(i.command + i.output)}\n$ ${i.command}\n${i.output.trimEnd()}\n${fence(i.command + i.output)}`];
    if (i.kind === "error") return [`> **Error:** ${i.text.replaceAll("\n", "\n> ")}`];
    return [];
  });
  return [`# ${thread.title}`, ...parts].join("\n\n") + "\n";
}

/** Saves the conversation in the Downloads folder. */
export function exportThread(threadId: string) {
  const thread = threadById(threadId);
  if (!thread) return;
  const url = URL.createObjectURL(new Blob([asMarkdown(thread)], { type: "text/markdown;charset=utf-8" }));
  const name = thread.title.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "") || "Chat";
  Object.assign(document.createElement("a"), { href: url, download: `${name}.md` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
