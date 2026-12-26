import { problemWith } from "./catalog";
import { native } from "./native";
import { expand } from "./prompts";
import { runOf, send, startThreads, stopGoal } from "./runner";
import { addItem, closeOpenItems, go, patchThread, threadById, uid, useStore } from "./store";
import type { Thread } from "./types";

const loops = new Map<string, number>();

const note = (threadId: string, text: string) => addItem(threadId, { id: uid(), kind: "text", text, agentId: threadById(threadId)?.agentId ?? "" });

/** Sends a command that's really a longer message. */
export function sendCommand(threadId: string, text: string) {
  const message = expand(text, useStore.getState().settings.goalMaxRounds);
  if (message) send(threadId, message.text, [], undefined, message);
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
      // Still busy with the last one, so this one is skipped instead of piling up.
      if (!runOf(threadId)) send(threadId, prompt);
    }, ms),
  );
  note(threadId, `This will be sent every ${first}: ${prompt}\n\nType \`/loop stop\` to end it. It also ends when Foresail closes.`);
}

export function runGoal(threadId: string, rest: string) {
  if (!/^(stop|off)?$/i.test(rest.trim())) return sendCommand(threadId, `/goal ${rest}`);
  note(threadId, stopGoal(threadId) ? "The goal is off. The agent stops after this reply." : "No goal is running in this chat. Start one with `/goal` and what you want done.");
}

const SWARM = [
  { name: "Architect", job: "Look into the task and how the code is built, list the exact files and interfaces to change, and propose the cleanest small plan. Think about design and edge cases. Don't change any files." },
  { name: "Builder", job: "Carry out the task cleanly, the way the rest of the project is written, and run the build and tests that matter." },
  { name: "Verifier", job: "Focus on checking: write or run tests for the task, look for edge cases and things that would break, and report concrete bugs or gaps." },
];

/** One task for three agents at once, each with its own job and its own copy of the project. */
export async function runSwarm(rest: string, chat?: Thread) {
  const task = rest.trim();
  if (!task) return;
  const { agents, projects, draft, found, keys } = useStore.getState();
  const usable = (id: string) => agents.some((a) => a.id === id && !problemWith(a, { found, keys }));
  const mine = (chat ? [chat.agentId] : draft.agentIds).filter(usable);
  // From a chat, the others you have join in. On the start screen you've picked who works.
  const team = chat || !mine.length ? [...new Set([...mine, ...agents.map((a) => a.id).filter(usable)])] : mine;
  if (!team.length) throw new Error("Install an agent first.");
  const project = projects.find((p) => p.id === (chat ?? draft).projectId);
  if (!project || !(await native.repo(project.path))?.has_commits) throw new Error("A swarm needs a Git project with at least one commit, so each agent can have its own copy.");
  const ids = await startThreads(task, [], { projectId: project.id, agentIds: SWARM.map((_, i) => team[i % team.length]), worktree: true, mode: (chat ?? draft).mode, plan: false, team: false }, (i) => ({
    text: `You are the ${SWARM[i].name} of three agents working on the same task at the same time, each in a separate copy of the project. ${SWARM[i].job}\n\nThe task: ${task}`,
    display: `${SWARM[i].name}: ${task}`,
  }));
  ids.forEach((id, i) => patchThread(id, () => ({ title: `${SWARM[i].name}: ${task.split("\n")[0]}`.slice(0, 80), titled: true })));
  go({ page: "thread", id: ids[0] });
}

/** Shows why a command couldn't run, in the chat it was typed in. */
export const orSay = (threadId: string, work: Promise<unknown>) => void work.catch((e) => addItem(threadId, { id: uid(), kind: "error", text: e instanceof Error ? e.message : String(e) }));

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
    sessions, at, rewind: at, used: undefined, counted: undefined, queue: [], status: "idle", unread: false, startedAt: undefined, updatedAt: Date.now(),
    items: closeOpenItems(thread.items).filter((i) => i.kind !== "aside"),
  };
  useStore.setState((s) => ({ threads: [copy, ...s.threads] }));
  go({ page: "thread", id });
}

/** The conversation as Markdown. */
export function asMarkdown(thread: Thread) {
  const name = useStore.getState().agents.find((a) => a.id === thread.agentId)?.name ?? "Agent";
  const fence = (text: string) => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  const parts = thread.items.flatMap((i) => {
    if (i.kind === "user") return [`## You\n\n${[i.text, ...(i.files ?? []).map((f) => `Attached: ${f.name}`)].filter(Boolean).join("\n\n")}`];
    if (i.kind === "text") return [`## ${name}\n\n${i.text}`];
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
