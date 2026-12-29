import { CLAUDE_KEEPS } from "./afar";
import { native } from "./native";
import { isRemote } from "./places";
import { usualModel } from "./providers";
import { probe } from "./runner";
import { useStore } from "./store";
import { profileOf } from "./profiles";
import { keysNote } from "./keys";
import { skillsNote } from "./skills";
import { foldersNote, isSpace, othersOf, partsOf } from "./spaces";
import { toolOn, toolsFor } from "./tools";
import type { Agent, Thread, Tool } from "./types";

type Json = any;
const { getState: get, setState: set } = useStore;

/** Every tool we know of: the ones set up on this computer, then what Claude has reported. */
export function allTools(tools: Tool[], own: string[]): Tool[] {
  return [...own.map((name) => tools.find((t) => t.name === name) ?? { name }), ...tools.filter((t) => !own.includes(t.name) && !t.own)];
}

/** The options every Claude process starts with, so chats, names and side questions all use the same account. */
export function claudeArgs(agent: Agent, off: { tools?: string[]; skills?: boolean } = {}) {
  const { settings, extras } = get();
  const config: Json = {};
  const own = settings.ownAccount && !agent.server;
  const model = agent.server ? usualModel(agent) : own ? "default" : undefined;
  if (own) {
    // Empty values win over ones in the person's own Claude settings, which can point at another server.
    config.env = { ANTHROPIC_BASE_URL: "", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: "" };
  }
  if (off.tools?.length) config.deniedMcpServers = off.tools.map((serverName) => ({ serverName }));
  if (off.skills && settings.skillsOff.length) {
    const names = settings.skillsOff.flatMap((folder) => [folder, extras.skills.find((s) => s.folder === folder)?.name ?? folder]);
    config.skillOverrides = Object.fromEntries(names.map((n) => [n, "off"]));
  }
  return [...agent.args, ...(Object.keys(config).length ? ["--settings", JSON.stringify(config)] : []), ...(model ? ["--model", model] : [])];
}

/** The same, for a chat: with the person's instructions, and only the tools and skills left on. */
export function chatArgs(agent: Agent, thread: Thread, note = "") {
  const { settings, tools, extras, projects, found } = get();
  const off = allTools(tools, extras.tools).map((t) => t.name).filter((n) => !toolOn(n, settings.tools));
  const project = projects.find((p) => p.id === thread.projectId);
  const theirs = isSpace(project) ? partsOf(thread).flatMap((p) => (p.project?.instructions?.trim() ? [`In ${p.name}:\n${p.project.instructions.trim()}`] : [])) : [];
  const rules = [note, foldersNote(thread), skillsNote(agent, thread.cwd), keysNote(thread), settings.instructions, ...theirs, project?.instructions, profileOf(thread, agent)?.instructions].map((r) => r && r.trim()).filter(Boolean).join("\n\n");
  // Installed through npm, Claude is a batch file, and those can't be given more than one line.
  const oneLine = /\.(cmd|bat)$/i.test(found[agent.command] ?? "");
  return [
    ...claudeArgs(agent, { tools: off, skills: true }),
    // Its own tools for files and commands would only find an empty folder here.
    ...(isRemote(thread.cwd) ? ["--tools", CLAUDE_KEEPS.join(",")] : []),
    ...(isRemote(thread.cwd) ? [] : othersOf(thread).flatMap((p) => ["--add-dir", p.path])),
    // Claude otherwise keeps the instructions a chat began with, even after they're changed here.
    "--system-prompt-snapshot", "off",
    ...(rules ? ["--append-system-prompt", oneLine ? rules.replace(/\s*\n\s*/g, " / ") : rules] : []),
  ];
}

export async function loadExtras() {
  set({ extras: await native.claudeExtras() });
}

const ask = (id: string, subtype: string) => JSON.stringify({ type: "control_request", request_id: id, request: { subtype } }) + "\n";

/** Asks Claude which tools it has. `connect` also starts the ones that are off, to see whether they work. */
export async function checkTools(connect: boolean) {
  const agent = get().agents.find((a) => a.driver === "claude" && !a.server && get().found[a.command]);
  if (!agent || get().checkingTools) return;
  set({ checkingTools: connect });
  const own = get().extras.tools;
  const cwd = await native.dataDir();
  const { args, secrets } = toolsFor(agent);
  const start = { command: agent.command, secrets, args: [...claudeArgs(agent, { tools: connect ? [] : own }), ...args, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], cwd, input: ask("start", "initialize") + ask("tools", "mcp_status"), keepOpen: true };
  const settled = (t: Tool) => t.status !== "pending";
  await probe(
    start,
    (m: Json, write) => {
      const servers = m?.response?.request_id === "tools" && m.response.response?.mcpServers;
      if (!servers) return;
      const tools: Tool[] = servers.map((s: Json) => ({ name: s.name, status: s.status, own: own.includes(s.name) }));
      if (connect || !get().tools.length) set({ tools });
      if (!connect || tools.every(settled)) return true;
      setTimeout(() => write(ask("tools", "mcp_status")), 1000);
    },
    25_000,
  );
  set((s) => ({ checkingTools: false, tools: connect ? s.tools.map((t) => (settled(t) ? t : { ...t, status: "failed" })) : s.tools }));
}
