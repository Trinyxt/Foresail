import { loadCommands } from "./models";
import { expand } from "./prompts";
import { askAside, send, sendTyped, startThreads } from "./runner";
import { canReview, secondOpinion, whoToAsk } from "./second";
import { docOf, inOwnWindow, openWindow, putBack, showChanges } from "./windows";
import { lentTo, skillMessage } from "./skills";
import { go, patchThread, setDraft, showSubagents, threadById, useStore } from "./store";
import { runInTerminal } from "./terminals";
import type { Agent, Attachment, Command, Thread } from "./types";
import { exportThread, forkThread, note, runGoal, runLimit, runLoop, runPlan, sendCommand, shrink } from "./workflows";

export interface AppCommand extends Command {
  /** The app does this itself instead of sending it to the agent. */
  run?: (rest: string, files: Attachment[]) => unknown;
  /** Only offered when the agent has no command of its own by that name. */
  spare?: boolean;
  /** Sends the attached files along. */
  sends?: boolean;
}

const GOAL = { name: "goal", hint: "Keep going until it's done and checked", args: "<task>" };
const SWARM = { name: "swarm", hint: "Split a big task between lots of subagents at once", args: "<task>" };
const REVIEW = { name: "review", hint: "Look for bugs in the changes", args: "[what to look at]", spare: true };
const GRILL = { name: "grill-me", hint: "Have the agent ask you questions before it starts", args: "[topic]", spare: true };
const RESUME = { name: "resume", hint: "Find another chat", run: () => useStore.setState({ palette: true }) };

/** Claude commands left out of the list: replaced by the app's own, only for a terminal, or gone again after one message. */
const HIDDEN = new Set([
  "btw", "clear", "model", "effort", "rename", "config", "color", "focus", "heapdump", "output-style", "fast", "advisor", "autocompact", "mcp", "agents", "list-agents", "import", "loop",
  "reload-skills", "reload-plugins", "auto-mode-setup", "workflow-launch-exec", "extra-usage", "ultrareview", "debug",
]);

const press = (id: string, label: string) => setTimeout(() => docOf(id).querySelector<HTMLElement>(`[data-pane="${id}"] [aria-label="${label}"]`)?.click());
const quote = (s: string) => (/^[\w:\\/.=,-]+$/.test(s) ? s : `'${s.replaceAll("'", "''")}'`);

/** Only these can start subagents that are shown here. */
const swarms = (agent: Agent | undefined) => agent?.driver === "claude" || agent?.driver === "codex";

/** What the app itself can do for a thread. */
function own(thread: Thread, agent: Agent | undefined): AppCommand[] {
  const { id } = thread;
  const asked = useStore.getState().agents.find((a) => a.id === whoToAsk(thread)?.agentId);
  const list: AppCommand[] = [
    { name: "btw", hint: "Ask something on the side, in a chat of its own on the right", args: "[question]", run: (question) => askAside(id, question) },
    { name: "model", hint: "Choose the agent and model", run: () => press(id, "Agent and model") },
    { name: "clear", hint: "Start fresh in a new chat, keeping this one", run: () => (setDraft({ projectId: thread.projectId, agentIds: [thread.agentId] }), go({ page: "home" })) },
    { name: "rename", hint: "Rename this chat", args: "[name]", run: (name) => (name ? patchThread(id, () => ({ title: name, titled: true })) : useStore.setState({ renaming: { id, place: "title" } })) },
    { name: "terminal", hint: "Open the terminal", run: () => useStore.setState((s) => ({ terminals: { ...s.terminals, [id]: true } })) },
    { name: "window", hint: inOwnWindow(id) ? "Put this chat back in the main window" : "Open this chat in its own window", run: () => (inOwnWindow(id) ? putBack(id) : openWindow(id)) },
    { name: "changes", hint: "See what changed in the project", run: () => (inOwnWindow(id) ? showChanges(id, true) : useStore.setState({ panel: true, aside: null, subagents: null })) },
    { name: "subagents", hint: "See what this chat's subagents are doing", run: () => showSubagents(id) },
    { ...GOAL, run: (rest) => runGoal(id, rest) },
    ...(swarms(agent) ? [{ ...SWARM, run: (rest: string) => rest.trim() && (sendCommand(id, `/swarm ${rest}`), showSubagents(id)) }] : []),
    { name: "limit", hint: "Stop and ask you after this many tokens", args: "<2M, or off>", run: (rest) => runLimit(id, rest) },
    { name: "loop", hint: "Send the same message every so often", args: "<5m message, or stop>", run: (rest) => runLoop(id, rest) },
    { name: "plan", hint: "Agree on a plan before anything is changed", args: "[task]", run: (rest) => runPlan(id, rest) },
    { ...REVIEW, run: (rest) => sendCommand(id, `/review ${rest}`) },
    { name: "second-opinion", hint: `Have ${asked ? asked.name : "another model"} look at the changes`, run: () => { if (canReview(threadById(id))) return secondOpinion(id); note(id, "There's nothing to look at yet. Once an agent has changed files here and is done, another model can."); } },
    { ...GRILL, run: (rest) => sendCommand(id, `/grill-me ${rest}`) },
    { name: "commit", hint: "Have the agent commit the changes", args: "[message]", spare: true, run: (rest) => sendCommand(id, `/commit ${rest}`) },
    { name: "pr", hint: "Have the agent open a pull request", args: "[title]", spare: true, run: (rest) => sendCommand(id, `/pr ${rest}`) },
    { name: "diff", hint: "Show the changes as a git diff", run: () => send(id, "!git diff") },
    { name: "branch", hint: "List branches, or start a new one", args: "[name]", run: (name) => send(id, name.trim() ? `!git switch -c ${quote(name.trim())}` : "!git branch") },
    { name: "fork", hint: "Carry on from here in a new chat, keeping this one", args: "[name]", run: (name) => forkThread(id, name) },
    { name: "export", hint: "Save this chat as a file in Downloads", run: () => exportThread(id) },
    { name: "theme", hint: "Change the colours, or make a theme of your own", run: () => useStore.setState({ settingsOpen: true, settingsPage: "Themes", palette: false }) },
    { name: "memory", hint: "See what your agents remember about this project", run: () => useStore.setState({ settingsOpen: true, settingsPage: "Memory", palette: false }) },
    { name: "key", hint: "Give the agent a key without putting it in the chat", run: () => useStore.setState({ settingsOpen: true, settingsPage: "Keys", palette: false }) },
    ...lentTo(agent).map((s): AppCommand => ({ name: s.name, hint: s.hint, args: "[task]", spare: true, run: (rest) => { const { text, display } = skillMessage(s, rest, thread.cwd); sendTyped(id, text, [], { display }); } })),
    RESUME,
  ];
  if (docOf(id).querySelector(`[data-pane="${id}"] [aria-label="Effort for ${agent?.name}"]`)) list.splice(2, 0, { name: "effort", hint: "Choose how hard it thinks", run: () => press(id, `Effort for ${agent!.name}`) });
  // Claude has a real one, which frees up space.
  if (agent?.driver !== "claude") list.push({ name: "compact", hint: "Shrink the chat to a short summary, to save tokens", spare: true, run: () => shrink(id) });
  if (agent?.driver === "claude") {
    const start = `${agent.command.includes(" ") ? "& " : ""}${[agent.command, ...agent.args, ...(useStore.getState().settings.ownAccount ? ["--setting-sources=project,local"] : []), "auth", "login"].map(quote).join(" ")}`;
    if (!agent.server) list.push({ name: "login", hint: "Sign in to Claude, in this chat's terminal", run: () => runInTerminal(id, start) });
  }
  if (agent?.driver === "codex" && !agent.server) list.push({ name: "login", hint: "Sign in with ChatGPT, in this chat's terminal", run: () => runInTerminal(id, `${agent.command.includes(" ") ? "& " : ""}${quote(agent.command)} login`) });
  return list;
}

/** What works before there's a chat. `launch` starts one once a folder and an agent are chosen. */
function atStart(launch: Launch, agent: Agent | undefined): AppCommand[] {
  const begin = (text: string, then?: (threadId: string) => void) => (rest: string, files: Attachment[]) => {
    const message = expand(`${text} ${rest}`, useStore.getState().settings.goalMaxRounds);
    return message && launch(async () => {
      const [id] = await startThreads(message.display!, files, undefined, () => message);
      then?.(id);
    });
  };
  return [
    { ...GOAL, sends: true, run: begin("/goal") },
    ...(swarms(agent) ? [{ ...SWARM, sends: true, run: begin("/swarm", showSubagents) }] : []),
    { name: "plan", hint: "Agree on a plan before anything is changed", args: "[task]", sends: true, run: (rest, files) => (setDraft({ plan: true }), rest.trim() ? launch(() => startThreads(rest.trim(), files)) : undefined) },
    { ...REVIEW, sends: true, run: begin("/review") },
    { ...GRILL, sends: true, run: begin("/grill-me") },
    ...lentTo(agent).map((s): AppCommand => ({ name: s.name, hint: s.hint, args: "[task]", spare: true, sends: true, run: (rest, files) => launch(() => { const { draft, projects } = useStore.getState(); const message = skillMessage(s, rest, projects.find((p) => p.id === draft.projectId)?.path ?? ""); return startThreads(message.display!, files, undefined, () => message); }) })),
    RESUME,
  ];
}

export type Launch = (start: () => Promise<unknown>) => Promise<void>;

/** Every command for this agent in this folder: the app's own first, then what the agent reports. */
export function commandsFor(agent: Agent | undefined, cwd: string, at: Thread | Launch): AppCommand[] {
  const { commands, catalogs, settings, extras } = useStore.getState();
  const off = new Set(settings.skillsOff.flatMap((f) => [f, extras.skills.find((s) => s.folder === f)?.name ?? f]));
  const reported = (agent && (commands[`${agent.id} ${cwd}`] ?? catalogs[agent.id]?.commands)) ?? [];
  const theirs = reported.filter((c) => !HIDDEN.has(c.name) && !off.has(c.name) && !c.name.startsWith("_"));
  const ours = (typeof at === "function" ? atStart(at, agent) : own(at, agent)).filter((c) => !c.spare || !theirs.some((t) => t.name === c.name));
  return [...ours, ...theirs.filter((c) => !ours.some((o) => o.name === c.name))];
}

/** Projects can have their own commands, so the list is read again for each folder. */
export function refreshCommands(agent: Agent | undefined, cwd: string) {
  if (agent && cwd) loadCommands(agent, cwd);
}
