/** What's taking up room in a chat, which the agent reads again for every step. */
import { chatArgs } from "./claude";
import { serverFor } from "./providers";
import { probe } from "./runner";
import { threadById, useStore } from "./store";
import { toolsFor } from "./tools";
import type { Item } from "./types";
import { noteFor } from "./bridge";

type Json = any;

export interface Part {
  id: string;
  name: string;
  tokens: number;
  /** What can be done about it, and the page in Settings for that. */
  tip?: string;
  page?: "Tools" | "Skills" | "Instructions";
}
export interface Filling {
  parts: Part[];
  /** Counted by the agent itself, and not worked out from what's in the chat. */
  exact: boolean;
  /** The steps with the longest output. */
  biggest: { id: string; name: string; tokens: number }[];
}

/** Close enough for text and code. */
const guess = (text: string | undefined) => Math.round((text?.length ?? 0) / 3.8);

/** What agents still have in front of them: everything since the chat was last summed up. */
const since = (items: Item[]) => items.slice(Math.max(0, items.findLastIndex((i) => i.kind === "text" && (!!i.summary || i.text.startsWith("The conversation so far has been summarised")))));

const KINDS: [test: RegExp, name: string][] = [[/^(Run|Start a subagent)$/, "What commands printed"], [/^Read$/, "Files it read"], [/^(Write|Edit)$/, "Files it changed"], [/^Search$/, "Searches"], [/^(Open page|Search the web)$/, "Web pages"], [/^(Look at|Try) the page$/, "Pages it looked at"]];

function said(items: Item[]) {
  const sums = new Map<string, number>();
  const add = (name: string, n: number) => n && sums.set(name, (sums.get(name) ?? 0) + n);
  const steps: Filling["biggest"] = [];
  for (const i of since(items)) {
    if (i.kind === "user") add("Your messages", guess(i.sent ?? i.text) + (i.files ?? []).filter((f) => f.image).length * 1500);
    if (i.kind === "text") add("Its replies", guess(i.text));
    if (i.kind === "helper") add("What subagents reported", guess(i.reply));
    if (i.kind !== "tool") continue;
    const n = guess(i.output) + guess(i.detail) + (i.picture ? 1100 : 0);
    add(KINDS.find(([test]) => test.test(i.label))?.[1] ?? "Other tools", n);
    steps.push({ id: i.id, name: `${i.label} ${i.detail.split("\n")[0]}`.slice(0, 90), tokens: n });
  }
  return { sums, biggest: steps.filter((s) => s.tokens >= 1500).sort((a, b) => b.tokens - a.tokens).slice(0, 3) };
}

const inOrder = (parts: Part[]) => parts.filter((p) => p.tokens >= 50).sort((a, b) => b.tokens - a.tokens);

/** Works it out from the chat. What the agent brings itself is whatever is left. */
export function estimate(items: Item[], size: number): Filling {
  const { sums, biggest } = said(items);
  const known = [...sums.values()].reduce((a, b) => a + b, 0);
  // The chat can hold more than the agent still reads.
  const fit = known > size && size ? size / known : 1;
  const parts = [...sums].map(([name, tokens]) => ({ id: name, name, tokens: Math.round(tokens * fit) }));
  const rest = Math.max(0, size - known);
  return { exact: false, biggest, parts: inOrder([...parts, { id: "own", name: "Instructions and tools it starts with", tokens: rest, ...(rest > 15_000 && { tip: "Turn off tools you don't use", page: "Tools" as const }) }]) };
}

/** Puts Claude Code's own count in plain words. */
export function readUsage(r: Json, items: Item[]): Filling | undefined {
  if (!Array.isArray(r?.categories)) return;
  const of = (id: string, name: string): number => r.categories.find((c: Json) => c.kind !== "free" && (c.id === id || c.name === name))?.tokens ?? 0;
  const m = r.messageBreakdown ?? {};
  const servers = new Map<string, number>();
  for (const t of r.mcpTools ?? []) if (t.isLoaded !== false) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + (t.tokens ?? 0));
  const mcp = of("mcp_tools", "MCP tools") || [...servers.values()].reduce((a, b) => a + b, 0);
  const most = [...servers].filter(([name]) => name !== "foresail").sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name);
  const skills = of("skills", "Skills");
  const memory = (r.memoryFiles ?? []).reduce((a: number, f: Json) => a + (f.tokens ?? 0), 0) || of("memory_files", "Memory files");
  const chat = of("messages", "Messages");
  const calls: Json[] = m.toolCallsByType ?? [];
  const label = (name: string) => (/^(Bash|PowerShell)$/.test(name) ? "What commands printed" : name === "Read" ? "Files it read" : /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(name) ? "Files it changed" : /^(Grep|Glob)$/.test(name) ? "Searches" : /^Web/.test(name) ? "Web pages" : /^(Agent|Task)$/.test(name) ? "What subagents reported" : /see_page|use_page/.test(name) ? "Pages it looked at" : "Other tools");
  const tools = new Map<string, number>();
  for (const c of calls) tools.set(label(c.name), (tools.get(label(c.name)) ?? 0) + (c.callTokens ?? 0) + (c.resultTokens ?? 0));
  const known = [...tools.values()].reduce((a, b) => a + b, 0) + (m.userMessageTokens ?? 0) + (m.assistantMessageTokens ?? 0);
  return {
    exact: true,
    biggest: said(items).biggest,
    parts: inOrder([
      ...[...tools].map(([name, tokens]) => ({ id: name, name, tokens })),
      { id: "you", name: "Your messages", tokens: m.userMessageTokens ?? 0 },
      { id: "it", name: "Its replies", tokens: m.assistantMessageTokens ?? 0 },
      { id: "rest", name: "Reminders and files", tokens: Math.max(0, chat - known) },
      { id: "own", name: "Claude Code itself", tokens: of("system_prompt", "System prompt") + of("system_tools", "System tools") },
      { id: "memory", name: "CLAUDE.md and memory", tokens: memory },
      { id: "mcp", name: "Connected tools", tokens: mcp, ...(most.length && mcp > 1000 && { tip: `Most of it is ${most.join(" and ")}. Turn off what you don't use`, page: "Tools" as const }) },
      { id: "skills", name: "Skills", tokens: skills, ...(skills > 2000 && { tip: "Turn off the ones you don't use", page: "Skills" as const }) },
    ]),
  };
}

/** Claude counts it itself, which uses no tokens. For the rest it's worked out here. */
export async function whatFills(threadId: string): Promise<Filling> {
  const thread = threadById(threadId)!;
  const agent = useStore.getState().agents.find((a) => a.id === thread.agentId);
  const session = thread.sessions[thread.agentId];
  const size = thread.filled?.[thread.agentId]?.size ?? 0;
  if (agent?.driver === "claude" && session) {
    const note = noteFor({ threadId, agent });
    const { args, secrets } = toolsFor(agent);
    const input = ["initialize", "get_context_usage"].map((subtype) => JSON.stringify({ type: "control_request", request_id: subtype, request: { subtype, ...(subtype !== "initialize" && { detail: "full" }) } }) + "\n").join("");
    const from = thread.rewind?.[agent.id];
    const usage = await probe(
      { onPc: true, command: agent.command, secrets, cwd: thread.cwd, input, keepOpen: true, args: [...chatArgs(agent, thread, note), ...args, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", ...(thread.model ? ["--model", thread.model] : []), "--resume", session, "--fork-session", "--no-session-persistence", ...(from ? ["--resume-session-at", from] : [])], ...serverFor(agent, thread.model) },
      (m: Json) => (m?.response?.request_id === "get_context_usage" ? { it: m.response.response } : undefined),
      25_000,
    );
    const read = readUsage(usage?.it, threadById(threadId)?.items ?? []);
    if (read) return read;
  }
  return estimate(threadById(threadId)?.items ?? [], size);
}

