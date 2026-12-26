import { send, startThreads } from "./runner";
import { addItem, go, patchThread, threadById, uid, useStore } from "./store";
import type { Thread } from "./types";

const loops = new Map<string, number>();

const note = (threadId: string, text: string) =>
  addItem(threadId, { id: uid(), kind: "text", text, agentId: threadById(threadId)?.agentId ?? "" });

/** Parses intervals like "30s", "5m", "1h" into milliseconds. */
function parseInterval(raw: string): number | null {
  const m = /^(\d+)\s*(s|m|h)$/i.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!n || n <= 0) return null;
  const unit = m[2].toLowerCase();
  return n * (unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : 1_000);
}

/** Stops any active scheduled loop on a thread. */
export function stopLoop(threadId: string): boolean {
  const timer = loops.get(threadId);
  if (!timer) return false;
  clearInterval(timer);
  loops.delete(threadId);
  return true;
}

/** Starts a repeating prompt on a thread (e.g. `/loop 5m check CI status`). */
export function runLoop(threadId: string, rest: string) {
  const trimmed = rest.trim();
  if (!trimmed || trimmed.toLowerCase() === "stop" || trimmed.toLowerCase() === "off") {
    note(threadId, stopLoop(threadId) ? "Loop stopped." : "No active loop on this chat.");
    return;
  }
  const [first, ...others] = trimmed.split(/\s+/);
  const ms = parseInterval(first);
  const prompt = others.join(" ").trim();
  if (!ms || !prompt) {
    note(threadId, "Usage: `/loop <interval> <prompt>` (e.g. `/loop 5m check tests`) or `/loop stop`.");
    return;
  }
  stopLoop(threadId);
  note(threadId, `Loop started (every ${first}): ${prompt}\n\nRun \`/loop stop\` to cancel.`);
  const timer = window.setInterval(() => {
    if (!threadById(threadId)) return stopLoop(threadId);
    send(threadId, prompt);
  }, ms);
  loops.set(threadId, timer);
}

/** Starts a real goal-persistence loop: keeps forcing the agent to continue until it emits `$stopgoal`. */
export function runGoal(threadId: string, task: string) {
  const body = task.trim();
  if (!body || body.toLowerCase() === "stop" || body.toLowerCase() === "off") {
    const had = !!threadById(threadId)?.goal;
    patchThread(threadId, () => ({ goal: undefined }));
    note(threadId, had ? "Goal loop stopped." : "Usage: `/goal <task>` (or `/goal stop` to cancel).");
    return;
  }
  const maxRounds = useStore.getState().settings.goalMaxRounds ?? 20;
  patchThread(threadId, () => ({ goal: { task: body, rounds: 1, maxRounds } }));
  send(
    threadId,
    `${body}\n\n---\nGoal mode is ACTIVE. Foresail will automatically keep prompting you until you finish.\nWork thoroughly: implement, audit, run tests/checks, and fix any issues.\nOnly when the ENTIRE goal is completely done and verified, include \`$stopgoal\` on its own line in your response. Do NOT include \`$stopgoal\` until you are finished.`,
    [],
    undefined,
    `/goal ${body}`,
  );
}

const SWARM_ROLES = [
  { name: "Architect", prompt: "Analyze the task and codebase architecture, list exact files/interfaces to change, and propose the cleanest minimal plan. Focus on design and edge cases." },
  { name: "Builder", prompt: "Implement the task cleanly in this worktree following existing repo conventions, and run relevant build/tests." },
  { name: "Verifier", prompt: "Focus on verification: write or run tests, audit edge cases and regressions, and report concrete bugs or gaps." },
];

/** Fans out a task across multiple agents side-by-side in separate worktrees with specialized roles. */
export async function runSwarm(thread: Thread, task: string) {
  const body = task.trim();
  if (!body) {
    note(thread.id, "Usage: `/swarm <task>`");
    return;
  }
  const { agents } = useStore.getState();
  const ids = agents.length >= 2 ? agents.slice(0, 3).map((a) => a.id) : [thread.agentId];
  try {
    const createdIds = await startThreads(body, [], {
      projectId: thread.projectId,
      agentIds: ids,
      worktree: true,
      mode: thread.mode,
      plan: false,
      team: false,
    });
    createdIds.forEach((id, i) => {
      const role = SWARM_ROLES[i % SWARM_ROLES.length];
      patchThread(id, (t) => ({ title: `[Swarm · ${role.name}] ${t.title}`.slice(0, 80), titled: true }));
      addItem(id, { id: uid(), kind: "text", text: `Swarm role assigned: **${role.name}** — ${role.prompt}`, agentId: threadById(id)?.agentId ?? "" });
    });
  } catch (e) {
    note(thread.id, `Couldn't start swarm: ${String(e)}`);
  }
}

/** Asks the agent to summarize/compact the conversation so far. */
export function runCompact(threadId: string) {
  send(
    threadId,
    "Summarize our conversation so far into a compact checkpoint: the goal, key decisions, files changed, current state, and next steps. Keep it concise so we can continue cleanly from here.",
    [],
    undefined,
    "/compact",
  );
}

/** Sends a structured code review prompt. */
export function runReview(threadId: string, target: string) {
  const scope = target.trim() ? `Focus on: ${target.trim()}` : "Review the current git diff / uncommitted changes.";
  send(
    threadId,
    `Perform a concise, rigorous code review. ${scope}\n\nReport real bugs, edge cases, security issues, and regressions only (skip style nitpicks). For each finding, give file:line, the problem, and a concrete fix. Do not modify files.`,
    [],
    undefined,
    target.trim() ? `/review ${target.trim()}` : "/review",
  );
}

/** Turns plan mode on for this thread and optionally sends a task. */
export function runPlan(threadId: string, task: string) {
  patchThread(threadId, () => ({ plan: true }));
  const body = task.trim();
  if (body) send(threadId, body);
  else note(threadId, "Plan mode enabled for this chat.");
}

/** Starts an interactive interview to clarify requirements before coding. */
export function runGrillMe(threadId: string, topic: string) {
  const body = topic.trim() || "the task we are about to work on";
  send(
    threadId,
    `Before writing any code, interview me about ${body}. Ask the sharpest clarifying questions needed to resolve ambiguous requirements, edge cases, and design decisions. Wait for my answers before making changes.`,
    [],
    undefined,
    topic.trim() ? `/grill-me ${topic.trim()}` : "/grill-me",
  );
}

/** Forks the current thread into a new independent chat with the same history. */
export function forkThread(thread: Thread, title?: string) {
  const id = uid();
  const copy: Thread = {
    ...thread,
    id,
    title: title?.trim() || `${thread.title} (fork)`,
    titled: true,
    group: undefined,
    sessions: {},
    at: undefined,
    rewind: undefined,
    queue: [],
    status: "idle",
    unread: false,
    items: thread.items.map((i) => ({ ...i, id: uid() })),
    updatedAt: Date.now(),
  };
  useStore.setState((s) => ({ threads: [copy, ...s.threads] }));
  go({ page: "thread", id });
}

/** Exports the current thread conversation as a Markdown file download. */
export function exportThread(thread: Thread) {
  const lines: string[] = [`# ${thread.title}`, ""];
  for (const item of thread.items) {
    if (item.kind === "user") lines.push(`## You\n\n${item.text}\n`);
    else if (item.kind === "text") lines.push(`## Assistant\n\n${item.text}\n`);
    else if (item.kind === "shell") lines.push(`### Shell: \`${item.command}\`\n\n\`\`\`\n${item.output}\n\`\`\`\n`);
    else if (item.kind === "error") lines.push(`> **Error:** ${item.text}\n`);
  }
  const slug = thread.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "chat";
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}.md`;
  a.click();
  URL.revokeObjectURL(url);
}
