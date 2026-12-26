import { loadCommands } from "./models";
import { askAside, send, startThreads } from "./runner";
import { go, patchThread, setDraft, useStore } from "./store";
import { runInTerminal } from "./terminals";
import type { Agent, Command, Thread } from "./types";
import { exportThread, forkThread, runCompact, runGoal, runGrillMe, runLoop, runPlan, runReview, runSwarm } from "./workflows";

export interface AppCommand extends Command {
  /** The app does this itself instead of sending it to the agent. */
  run?: (rest: string) => void;
}

/** Claude commands left out of the list: replaced by the app's own, only for a terminal, or gone again after one message. */
const HIDDEN = new Set([
  "btw", "clear", "model", "effort", "rename", "config", "color", "focus", "heapdump", "output-style", "fast", "advisor", "autocompact", "mcp", "agents", "list-agents", "import", "loop",
  "reload-skills", "reload-plugins", "auto-mode-setup", "workflow-launch-exec", "extra-usage", "ultrareview", "debug",
]);

const press = (id: string, label: string) => setTimeout(() => document.querySelector<HTMLElement>(`[data-pane="${id}"] [aria-label="${label}"]`)?.click());
const quote = (s: string) => (/^[\w:\\/.=,-]+$/.test(s) ? s : `'${s.replaceAll("'", "''")}'`);

/** What the app itself can do for a thread. */
function own(thread: Thread, agent: Agent | undefined): AppCommand[] {
  const { id } = thread;
  const list: AppCommand[] = [
    { name: "model", hint: "Choose the agent and model", run: () => press(id, "Agent and model") },
    { name: "clear", hint: "Start fresh in a new chat, keeping this one", run: () => (setDraft({ projectId: thread.projectId, agentIds: [thread.agentId] }), go({ page: "home" })) },
    { name: "rename", hint: "Rename this chat", args: "[name]", run: (name) => (name ? patchThread(id, () => ({ title: name, titled: true })) : useStore.setState({ renaming: { id, place: "title" } })) },
    { name: "terminal", hint: "Open the terminal", run: () => useStore.setState((s) => ({ terminals: { ...s.terminals, [id]: true } })) },
    { name: "changes", hint: "See what changed in the project", run: () => useStore.setState({ panel: true, aside: null }) },
    { name: "goal", hint: "Work thoroughly until the task is done and verified", args: "<task>", run: (task) => runGoal(id, task) },
    { name: "swarm", hint: "Run a task across multiple agents in parallel worktrees", args: "<task>", run: (task) => void runSwarm(thread, task) },
    { name: "loop", hint: "Repeat a prompt on an interval (or 'stop')", args: "<interval> <prompt>", run: (rest) => runLoop(id, rest) },
    { name: "compact", hint: "Summarize this conversation into a compact checkpoint", run: () => runCompact(id) },
    { name: "review", hint: "Review the current diff or a specified target", args: "[target]", run: (target) => runReview(id, target) },
    { name: "plan", hint: "Enable plan mode for this chat", args: "[task]", run: (task) => runPlan(id, task) },
    { name: "grill-me", hint: "Interview me to clarify requirements before coding", args: "[topic]", run: (topic) => runGrillMe(id, topic) },
    { name: "commit", hint: "Stage and commit current changes", args: "[message]", run: (msg) => send(id, msg ? `Inspect git status and git diff, then stage and commit the changes with the commit message: ${msg}` : "Inspect git status and git diff, write a concise commit message, and stage and commit the changes.", [], undefined, msg ? `/commit ${msg}` : "/commit") },
    { name: "diff", hint: "Show the current git diff", run: () => send(id, "!git diff") },
    { name: "pr", hint: "Prepare and create a pull request for this branch", args: "[title]", run: (title) => send(id, `Inspect the branch commits and diff against the base branch, then create a pull request using gh pr create${title ? ` with title: ${title}` : " with a concise title and summary"}.`, [], undefined, title ? `/pr ${title}` : "/pr") },
    { name: "branch", hint: "List branches or create and switch to a new one", args: "[name]", run: (name) => send(id, name ? `!git checkout -b ${name.trim()}` : "!git branch") },
    { name: "fork", hint: "Fork this chat into a new independent chat", args: "[title]", run: (title) => forkThread(thread, title) },
    { name: "export", hint: "Export this chat to a Markdown file", run: () => exportThread(thread) },
    { name: "resume", hint: "Search and switch to another chat", run: () => useStore.setState({ palette: true }) },
  ];
  if (document.querySelector(`[data-pane="${id}"] [aria-label="Effort for ${agent?.name}"]`)) list.splice(1, 0, { name: "effort", hint: "Choose how hard it thinks", run: () => press(id, `Effort for ${agent!.name}`) });
  if (agent?.driver === "claude") {
    const start = `${agent.command.includes(" ") ? "& " : ""}${[agent.command, ...agent.args, ...(useStore.getState().settings.ownAccount ? ["--setting-sources=project,local"] : []), "auth", "login"].map(quote).join(" ")}`;
    list.unshift({ name: "btw", hint: "Ask something on the side, in a chat of its own on the right", args: "[question]", run: (question) => askAside(id, question) });
    if (!agent.server) list.push({ name: "login", hint: "Sign in to Claude, in this chat's terminal", run: () => runInTerminal(id, start) });
  }
  if (agent?.driver === "codex" && !agent.server) list.push({ name: "login", hint: "Sign in with ChatGPT, in this chat's terminal", run: () => runInTerminal(id, `${agent.command.includes(" ") ? "& " : ""}${quote(agent.command)} login`) });
  return list;
}

/** Commands available on the start screen before a chat exists. */
function homeCommands(): AppCommand[] {
  return [
    {
      name: "goal", hint: "Work thoroughly until the task is done and verified", args: "<task>",
      run: (task) => {
        const body = task.trim();
        if (!body) return;
        const wrapped = `${body}\n\n---\nGoal mode is ACTIVE. Foresail will automatically keep prompting you until you finish.\nWork thoroughly: implement, audit, run tests/checks, and fix any issues.\nOnly when the ENTIRE goal is completely done and verified, include \`$stopgoal\` on its own line in your response. Do NOT include \`$stopgoal\` until you are finished.`;
        const maxRounds = useStore.getState().settings.goalMaxRounds ?? 20;
        void startThreads(wrapped, [], undefined, `/goal ${body}`).then((ids) => {
          if (ids[0]) patchThread(ids[0], () => ({ goal: { task: body, rounds: 1, maxRounds } }));
        });
      },
    },
    {
      name: "swarm", hint: "Run a task across multiple agents in parallel worktrees", args: "<task>",
      run: (task) => {
        if (!task.trim()) return;
        const { draft, agents } = useStore.getState();
        const stub = { id: "", projectId: draft.projectId, agentId: draft.agentIds[0] ?? agents[0]?.id ?? "", mode: draft.mode } as Thread;
        void runSwarm(stub, task);
      },
    },
    { name: "plan", hint: "Start in plan mode", args: "[task]", run: (task) => (setDraft({ plan: true }), task.trim() && void startThreads(task)) },
    {
      name: "review", hint: "Review the current diff or a specified target", args: "[target]",
      run: (target) => {
        const scope = target.trim() ? `Focus on: ${target.trim()}` : "Review the current git diff / uncommitted changes.";
        void startThreads(`Perform a concise, rigorous code review. ${scope}\n\nReport real bugs, edge cases, security issues, and regressions only (skip style nitpicks). For each finding, give file:line, the problem, and a concrete fix. Do not modify files.`, [], undefined, target.trim() ? `/review ${target.trim()}` : "/review");
      },
    },
    {
      name: "grill-me", hint: "Interview me to clarify requirements before coding", args: "[topic]",
      run: (topic) => {
        const body = topic.trim() || "the task we are about to work on";
        void startThreads(`Before writing any code, interview me about ${body}. Ask the sharpest clarifying questions needed to resolve ambiguous requirements, edge cases, and design decisions. Wait for my answers before making changes.`, [], undefined, topic.trim() ? `/grill-me ${topic.trim()}` : "/grill-me");
      },
    },
    { name: "resume", hint: "Search and switch to another chat", run: () => useStore.setState({ palette: true }) },
  ];
}

/** Every command for this agent in this folder: the app's own first, then what the agent reports. */
export function commandsFor(agent: Agent | undefined, cwd: string, thread?: Thread): AppCommand[] {
  const { commands, catalogs, settings, extras } = useStore.getState();
  const off = new Set(settings.skillsOff.flatMap((f) => [f, extras.skills.find((s) => s.folder === f)?.name ?? f]));
  const reported = (agent && (commands[`${agent.id} ${cwd}`] ?? catalogs[agent.id]?.commands)) ?? [];
  return [...(thread ? own(thread, agent) : homeCommands()), ...reported.filter((c) => !HIDDEN.has(c.name) && !off.has(c.name) && !c.name.startsWith("_"))];
}

/** Projects can have their own commands, so the list is read again for each folder. */
export function refreshCommands(agent: Agent | undefined, cwd: string) {
  if (agent && cwd) loadCommands(agent, cwd);
}
