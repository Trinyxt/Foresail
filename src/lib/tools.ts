/** Tools that are set up once, here, and handed to every agent that can take them. */
import { native, type StartOptions } from "./native";
import { OURS, shortened, type BridgeWay } from "./bridge";
import { patchTools, useStore } from "./store";
import type { Agent, SharedTool } from "./types";

/** Agents put a tool's name in front of what it can do, with anything unusual replaced. */
export const plainName = (name: string) => name.replace(/[^\w-]/g, "_");

/** Shared tools are on until they're turned off. Of the rest, only the ones connected to the Claude account are. */
export const toolOn = (name: string, choices: Record<string, boolean>, shared: SharedTool[] = useStore.getState().settings.shared) => choices[name] ?? (shared.some((t) => t.name === name) || name.startsWith("claude.ai "));

const takesOpenCode = (a: Agent) => a.driver === "text" && !a.server && /(^|[\\/])opencode(\.\w+)?$/i.test(a.command);
/** Whether this agent can be handed tools as it starts. */
export const takesTools = (a: Agent) => a.driver !== "text" || takesOpenCode(a);

/** What Codex has of its own that was turned off here. Others are left as Codex has them. */
export const codexOff = () => {
  const { settings, extras } = useStore.getState();
  return extras.codex.filter((t) => t.on && settings.tools[codexKey(t.name)] === false && /^[\w-]+$/.test(t.name)).map((t) => t.name);
};
export const codexKey = (name: string) => `codex ${name}`;

/** Programs installed through npm are batch files on Windows, which need this to start. */
const windows = ({ command = "", args = [] }: SharedTool, found: Record<string, string | null>) => (/\.(cmd|bat)$/i.test(found[command] ?? "") ? ["cmd", "/c", command, ...args] : [command, ...args]);

const holder = (tool: SharedTool, name: string) => (tool.url ? `FORESAIL_TOOL_${plainName(tool.name)}_${plainName(name)}`.toUpperCase().replaceAll("-", "_") : name);

/** The shared tools an agent gets. One it already has under the same name is its own business. */
export function sharedFor(agent: Agent) {
  const { settings, extras } = useStore.getState();
  if (!takesTools(agent)) return [];
  const own = agent.driver === "claude" ? extras.tools : agent.driver === "codex" ? extras.codex.map((t) => t.name) : [];
  return settings.shared.filter((t) => toolOn(t.name, settings.tools) && !own.includes(t.name));
}

/** Claude and Codex look tools up when they need them, but only with models they know. Anything else reads all about every tool at each step, unless it's kept short here. */
const readsAll = (agent: Agent) => !!agent.server || agent.driver === "text";

/** The same tool, started so that the agent gets the short version. */
function keepShort(tool: SharedTool, found: Record<string, string | null>): SharedTool {
  // Without a key it may be one the agent signs in to by itself.
  if (tool.url && !tool.secrets.length) return tool;
  const { url, ...rest } = tool;
  const way = shortened(url ? ["--web", url, ...tool.secrets.map((n) => `${n}=${holder(tool, n)}`)] : windows(tool, found));
  return way ? { ...rest, ...way, secrets: tool.secrets.map((n) => holder(tool, n)) } : tool;
}

/** The variable that holds the way back to the app. The Rust side fills it in. */
const BRIDGE = "FORESAIL_BRIDGE";

/** Added to an agent's start so it has them. Keys are only named here: the Rust side fills them in. */
export function toolsFor(agent: Agent, bridge?: BridgeWay, /** Other folders it can work in, for OpenCode. The rest are told in their own way. */ folders: string[] = []): Required<Pick<StartOptions, "args" | "env" | "secrets">> & Pick<StartOptions, "bridge"> {
  const none = { args: [], env: {}, secrets: [], ...(bridge && { bridge: bridge.token }) };
  const shared = sharedFor(agent).filter((t) => t.name !== OURS);
  const own: SharedTool[] = bridge && takesTools(agent) ? [{ id: "", name: OURS, command: bridge.command, args: [bridge.flag], secrets: [BRIDGE] }] : [];
  const { found, settings } = useStore.getState();
  const tools = [...(settings.shortTools && readsAll(agent) ? shared.map((t) => keepShort(t, found)) : shared), ...own];
  const secrets = shared.flatMap((t) => t.secrets.map((name) => ({ id: t.id, name, as: holder(t, name) })));
  const from = (t: SharedTool, wrap: (v: string) => string) => Object.fromEntries(t.secrets.map((n) => [n, wrap(holder(t, n))]));
  if (agent.driver === "claude") {
    if (!tools.length) return none;
    const mcpServers = Object.fromEntries(
      tools.map((t) => {
        const [command, ...args] = windows(t, found);
        return [t.name, t.url ? { type: "http", url: t.url, headers: from(t, (v) => `\${${v}}`) } : { command, args, env: from(t, (v) => `\${${v}}`), /* Not kept back until it searches for them, or it wouldn't think of them. */ ...(t.name === OURS && { alwaysLoad: true }) }];
      }),
    );
    return { ...none, args: ["--mcp-config", JSON.stringify({ mcpServers })], secrets };
  }
  if (agent.driver === "codex") {
    const text = JSON.stringify;
    const set = tools.flatMap((t) => {
      const [command, ...args] = windows(t, found);
      const at = `mcp_servers.${t.name}`;
      return t.url
        ? [`${at}.url=${text(t.url)}`, ...(t.secrets.length ? [`${at}.env_http_headers={${t.secrets.map((n) => `${text(n)}=${text(holder(t, n))}`).join(",")}}`] : [])]
        : [`${at}.command=${text(command)}`, `${at}.args=${text(args)}`, ...(t.secrets.length ? [`${at}.env_vars=${text(t.secrets)}`] : []), ...(t.name === OURS ? [`${at}.default_tools_approval_mode="approve"`, `${at}.tool_timeout_sec=86400`] : [])];
    });
    return { ...none, args: [...set, ...codexOff().map((n) => `mcp_servers.${n}.enabled=false`)].flatMap((c) => ["-c", c]), secrets };
  }
  // Without someone to ask, it turns down everything outside the folder it starts in.
  const open = agent.driver === "text" && takesTools(agent) && folders.length > 0 && { permission: { external_directory: Object.fromEntries(folders.flatMap((f) => [...new Set([f, f.replaceAll("\\", "/")])].map((p) => [`${p.replace(/[\\/]$/, "")}${p.includes("\\") ? "\\" : "/"}**`, "allow"]))) } };
  if (!tools.length && !open) return none;
  const mcp = Object.fromEntries(tools.map((t) => [t.name, t.url ? { type: "remote", url: t.url, enabled: true, headers: from(t, (v) => `{env:${v}}`) } : { type: "local", command: windows(t, found), enabled: true, ...(t.name === OURS && { environment: from(t, (v) => `{env:${v}}`), timeout: 86_400_000 }) }]));
  // With the project somewhere else, what it comes with would only find an empty folder here.
  const off = bridge?.away && { tools: Object.fromEntries(["bash", "edit", "write", "patch", "read", "grep", "glob", "list"].map((t) => [t, false])) };
  return { ...none, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ mcp, ...off, ...open }) }, secrets };
}

/** After this many messages without being used, a tool is only costing something. */
export const IDLE = 20;

/** Every tool an agent has with it, by the name it's known by here. */
function carried(agent: Agent): string[] {
  const { settings, extras, tools } = useStore.getState();
  const shared = sharedFor(agent).map((t) => t.name);
  if (agent.driver === "claude") return [...new Set([...shared, ...extras.tools, ...tools.filter((t) => !t.own).map((t) => t.name)])].filter((n) => toolOn(n, settings.tools));
  if (agent.driver === "codex") return [...shared, ...extras.codex.filter((t) => t.on && settings.tools[codexKey(t.name)] !== false).map((t) => codexKey(t.name))];
  return [];
}

/** Keeps count of which tools were along for a message, and which of them were any use. */
export function countTools(agents: Agent[], used: Set<string>) {
  const along = new Set(agents.flatMap(carried));
  if (!along.size) return;
  patchTools((log) => ({
    ...log,
    ...Object.fromEntries([...along].map((name) => {
      const had = log[name] ?? { uses: 0, idle: 0 };
      return [name, used.has(plainName(name.replace(/^codex /, ""))) ? { uses: had.uses + 1, idle: 0 } : { ...had, idle: had.idle + 1 }];
    })),
  }));
}

/** The ones that are on and haven't been used in a good while. */
export function unusedTools() {
  const { settings, extras, toolLog } = useStore.getState();
  const on = (name: string) => (name.startsWith("codex ") ? settings.tools[name] !== false && extras.codex.some((t) => t.on && codexKey(t.name) === name) : toolOn(name, settings.tools));
  return Object.keys(toolLog).filter((name) => toolLog[name].idle >= IDLE && on(name));
}

/** Names agents and the system need for themselves. */
export const TAKEN = /^(PATH|HOME|USERPROFILE|TEMP|TMP|SYSTEMROOT|COMSPEC|SHELL)$|^(ANTHROPIC|CLAUDE|OPENAI|CODEX|FORESAIL|OPENCODE)_/i;

/** What's wrong with a tool, if anything. */
export function problemWithTool(tool: SharedTool, others: SharedTool[]) {
  if (!/^[\w-]{1,40}$/.test(tool.name)) return "Use only letters, numbers, dashes and underscores in the name.";
  if (tool.name.toLowerCase() === OURS) return "Foresail's own tools have that name. Pick another one.";
  if (others.some((t) => t.id !== tool.id && t.name.toLowerCase() === tool.name.toLowerCase())) return `There's already a tool called ${tool.name}.`;
  if (tool.url !== undefined) {
    let url: URL | undefined;
    try {
      url = new URL(tool.url);
    } catch {
      // Said below.
    }
    const local = url && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && local))) return "The address has to start with https://, unless it's on this computer.";
  } else if (!tool.command) return "Type the command that starts it.";
  const taken = tool.url === undefined && tool.secrets.find((n) => TAKEN.test(n));
  if (taken) return `${taken} is a name agents use themselves, so a tool can't have it here.`;
}

/** Saves a tool, with the keys that were typed in for it. The ones it no longer has are thrown away. */
export async function saveTool(tool: SharedTool, values: Record<string, string>) {
  const { settings } = useStore.getState();
  const before = settings.shared.find((t) => t.id === tool.id);
  if (Object.keys(values).length) await native.saveToolSecrets(tool.id, values);
  const gone = before?.secrets.filter((n) => !tool.secrets.includes(n)) ?? [];
  if (gone.length) await native.removeToolSecrets(tool.id, gone);
  useStore.setState((s) => ({ settings: { ...s.settings, shared: before ? s.settings.shared.map((t) => (t.id === tool.id ? tool : t)) : [...s.settings.shared, tool] } }));
  if (tool.command) {
    const found = await native.find([tool.command]);
    useStore.setState((s) => ({ found: { ...s.found, ...found } }));
  }
}

export async function removeTool(tool: SharedTool) {
  useStore.setState((s) => ({ settings: { ...s.settings, shared: s.settings.shared.filter((t) => t.id !== tool.id) } }));
  await native.removeToolSecrets(tool.id, tool.secrets);
}

/** Lets the other agents use one that's set up in Claude Code. */
export async function shareClaudeTool(name: string) {
  const id = crypto.randomUUID();
  const { command, args, url, secrets } = await native.adoptTool(id, name);
  const tool: SharedTool = { id, name: plainName(name), ...(url ? { url } : { command: command!, args }), secrets };
  const { settings } = useStore.getState();
  const problem = problemWithTool(tool, settings.shared);
  if (problem) {
    await native.removeToolSecrets(id, secrets);
    throw new Error(problem);
  }
  // Claude has its own, which follows this switch from now on.
  useStore.setState((s) => ({ settings: { ...s.settings, tools: { ...s.settings.tools, [name]: true } } }));
  await saveTool(tool, {});
}
