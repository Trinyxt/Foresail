import { loadCommands } from "./models";
import { askAside } from "./runner";
import { go, patchThread, setDraft, showSubagents, useStore } from "./store";
import { runInTerminal } from "./terminals";
import type { Agent, Command, Thread } from "./types";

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
    { name: "changes", hint: "See what changed in the project", run: () => useStore.setState({ panel: true, aside: null, subagents: null }) },
    { name: "subagents", hint: "See what this chat's subagents are doing", run: () => showSubagents(id) },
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

/** Every command for this agent in this folder: the app's own first, then what the agent reports. */
export function commandsFor(agent: Agent | undefined, cwd: string, thread?: Thread): AppCommand[] {
  const { commands, catalogs, settings, extras } = useStore.getState();
  const off = new Set(settings.skillsOff.flatMap((f) => [f, extras.skills.find((s) => s.folder === f)?.name ?? f]));
  const reported = (agent && (commands[`${agent.id} ${cwd}`] ?? catalogs[agent.id]?.commands)) ?? [];
  return [...(thread ? own(thread, agent) : []), ...reported.filter((c) => !HIDDEN.has(c.name) && !off.has(c.name) && !c.name.startsWith("_"))];
}

/** Projects can have their own commands, so the list is read again for each folder. */
export function refreshCommands(agent: Agent | undefined, cwd: string) {
  if (agent && cwd) loadCommands(agent, cwd);
}
