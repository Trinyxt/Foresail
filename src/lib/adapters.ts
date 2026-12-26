import { agyArgs, agyCoderArgs, isAgy } from "./agy";
import { chatArgs } from "./claude";
import { native, type StartOptions } from "./native";
import { serverArgs, serverFor, usualModel } from "./providers";
import { allowedEffort } from "./catalog";
import { addItem, patchItem, patchThread, threadById, uid, useStore } from "./store";
import { BLOCKED } from "./team";
import type { Agent, Attachment, Item, Question, TeamRole, Thread, Tokens } from "./types";

/** What one agent needs to take a turn, and how to read what it prints. */
export interface Turn {
  start: Omit<StartOptions, "run" | "cwd" | "command">;
  line(text: string): void;
}
export interface TurnContext {
  run: string;
  thread: Thread;
  agent: Agent;
  prompt: string;
  files: Attachment[];
  /** The contents of the attached pictures, by path. */
  images: Record<string, string>;
  /** The job this is, when a team shares the task. */
  role?: TeamRole;
  /** Tokens this turn took. */
  spent(tokens: Tokens): void;
  /** The agent says the turn is over. */
  done(error?: string): void;
}

type Json = any;
const parse = (line: string): Json => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

/* Shared: text that arrives in pieces lands in one "live" item. */
function live(threadId: string, kind: "text" | "thinking", agentId: string) {
  const isLive = (i: Item) => i.kind === kind && !!i.live;
  return {
    append(piece: string) {
      if (!threadById(threadId)?.items.some(isLive)) {
        addItem(threadId, kind === "text" ? { id: uid(), kind, text: "", agentId, live: true } : { id: uid(), kind, text: "", live: true });
      }
      patchItem(threadId, isLive, (i) => ({ ...i, text: (i as { text: string }).text + piece }) as Item);
    },
    settle(full?: string) {
      const exists = threadById(threadId)?.items.some(isLive);
      if (!exists && full) addItem(threadId, kind === "text" ? { id: uid(), kind, text: full, agentId } : { id: uid(), kind, text: full });
      patchItem(threadId, isLive, (i) => ({ ...i, text: full ?? (i as { text: string }).text, live: false }) as Item);
    },
  };
}

const short = (path: string, cwd: string) => {
  const p = path.replaceAll("\\", "/");
  const root = cwd.replaceAll("\\", "/").replace(/\/$/, "") + "/";
  return p.toLowerCase().startsWith(root.toLowerCase()) ? p.slice(root.length) : p;
};

export function describeTool(name: string, input: Json, cwd: string): { label: string; detail: string } {
  const file = input?.file_path ?? input?.notebook_path ?? input?.path;
  switch (name) {
    case "Bash":
    case "PowerShell":
      return { label: "Run", detail: input?.command ?? "" };
    case "Read":
      return { label: "Read", detail: short(file ?? "", cwd) };
    case "Write":
      return { label: "Write", detail: short(file ?? "", cwd) };
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return { label: "Edit", detail: short(file ?? "", cwd) };
    case "Glob":
    case "Grep":
      return { label: "Search", detail: input?.pattern ?? "" };
    case "WebFetch":
    case "web_fetch":
      return { label: "Open page", detail: input?.url ?? "" };
    case "WebSearch":
    case "web_search":
      return { label: "Search the web", detail: input?.query ?? "" };
    case "Task":
    case "Agent":
      return { label: "Start a helper", detail: input?.description ?? "" };
    case "ExitPlanMode":
      return { label: "Go ahead with this plan", detail: input?.plan ?? "" };
    default: {
      const detail = input && Object.keys(input).length ? JSON.stringify(input) : "";
      return { label: name.replace(/^mcp__/, "").replaceAll("__", " "), detail };
    }
  }
}

const resultText = (content: Json): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => c.text ?? "").join("\n") : "";

/** A short transcript, for an agent joining a thread it hasn't seen. */
function catchUp(thread: Thread, prompt: string, most = 24_000) {
  const past = thread.items
    .slice(0, thread.items.findLastIndex((i) => i.kind === "user"))
    .flatMap((i) => (i.kind === "user" ? [`User: ${i.text}`] : i.kind === "text" ? [`Assistant: ${i.text}`] : []))
    .join("\n\n");
  return past && most > 0 ? `Here is the conversation so far:\n\n${past.slice(-most)}\n\nContinue from there. The new message is:\n\n${prompt}` : prompt;
}

const withFiles = (prompt: string, paths: string[]) => (paths.length ? `${prompt}\n\nAttached files:\n${paths.map((p) => `- ${p}`).join("\n")}`.trim() : prompt);

/** Pictures are sent themselves; for the rest, and for pictures that came from disk, the agent gets the path. */
const pathsToMention = (files: Attachment[]) => files.flatMap((f) => (f.image ? (f.source ? [f.source] : []) : [f.path]));

/** Attaching a file is permission to read it, so Claude doesn't ask again. */
function readRules(thread: Thread) {
  const paths = thread.items.flatMap((i) => (i.kind === "user" ? pathsToMention(i.files ?? []) : []));
  return [...new Set(paths)]
    .filter((p) => !/[()*]/.test(p))
    .map((p) => p.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`))
    .flatMap((p) => [`Read(/${p})`, `Read(/${p}/**)`]);
}

function without(all: Record<string, string> | undefined, key: string) {
  const { [key]: _, ...rest } = all ?? {};
  return rest;
}

const effortFor = (thread: Thread, agent: Agent) => allowedEffort(thread.effort, agent, thread.model, useStore.getState().catalogs);

/* ---- Claude Code: JSON lines both ways, so it can stop and ask ---- */

function claude({ run, thread, agent, prompt, files, images, role, spent, done }: TurnContext): Turn {
  /** Replies the CLI writes itself: a command's result, or what went wrong. Which one shows at the end. */
  let said = "";
  const { id, cwd } = thread;
  const text = live(id, "text", agent.id);
  const thinking = live(id, "thinking", agent.id);
  // The checker starts with a clear head, outside the conversation.
  const fresh = role === "check";
  const session = fresh ? undefined : thread.sessions[agent.id];
  const mode = (role ? role === "plan" : thread.plan) ? "plan" : { ask: "manual", edits: "acceptEdits", auto: "auto", full: "bypassPermissions" }[thread.mode];

  const args = [...chatArgs(agent, thread), "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-prompt-tool", "stdio", "--permission-mode", mode];
  if (thread.model) args.push("--model", thread.model);
  const effort = effortFor(thread, agent);
  if (effort) args.push("--effort", effort);
  if (session) args.push("--resume", session);
  // Going back to an earlier reply starts a new session, so the old one is let go of now. If this
  // fails, trying again tells the conversation so far instead.
  const from = thread.rewind?.[agent.id];
  if (session && from) args.push("--resume-session-at", from, "--fork-session");
  const before = from ?? thread.at?.[agent.id];
  let lastReply = "";
  // A turn that's cut short leaves no reply to come back to.
  if (!fresh) patchThread(id, (t) => ({ at: without(t.at, agent.id), rewind: without(t.rewind, agent.id), ...(from && { sessions: without(t.sessions, agent.id) }) }));

  const rules = readRules(thread);
  if (rules.length) args.push("--allowedTools", ...rules);

  if (role && BLOCKED[role].length) args.push("--disallowedTools", ...BLOCKED[role]);

  const full = withFiles(prompt, pathsToMention(files));
  // A command has to come first in the message to count as one.
  const words = session || fresh || full.startsWith("/") ? full : catchUp(thread, full);
  const pictures = files.flatMap((f) => (f.image && images[f.path] ? [{ type: "image", source: { type: "base64", media_type: f.image, data: images[f.path] } }] : []));
  const message = { type: "user", message: { role: "user", content: pictures.length ? [...pictures, ...(words ? [{ type: "text", text: words }] : [])] : words } };

  return {
    start: { args, input: JSON.stringify(message) + "\n", keepOpen: true, ...serverFor(agent, thread.model) },
    line(raw) {
      const m = parse(raw);
      // Helpers report through the tool that started them; their own chatter stays out of the thread.
      if (!m || m.parent_tool_use_id) return;

      if (m.type === "system" && m.subtype === "init") {
        if (!fresh) patchThread(id, (t) => ({ sessions: { ...t.sessions, [agent.id]: m.session_id } }));
      } else if (m.type === "system" && m.subtype === "api_retry" && m.error_status === 401) {
        // It would retry for minutes, but a rejected sign-in won't fix itself.
        done(agent.server ? `${agent.name} didn't accept your key. Add a new one on the Agents page, then send this again.` : `${agent.name} couldn't sign in. Type /login below to sign in again, or check the server and token in its settings, then send this again.`);
      } else if (m.type === "system" && m.subtype === "compact_boundary") {
        addItem(id, { id: uid(), kind: "text", agentId: agent.id, text: "The conversation so far has been summarised to free up space." });
      } else if (m.type === "stream_event" && m.event?.type === "content_block_delta") {
        if (m.event.delta.type === "text_delta") text.append(m.event.delta.text);
        if (m.event.delta.type === "thinking_delta") thinking.append(m.event.delta.thinking);
      } else if (m.type === "assistant") {
        if (m.message.model === "<synthetic>") {
          said = resultText(m.message.content) || said;
          return;
        }
        lastReply = m.uuid ?? lastReply;
        for (const block of m.message.content) {
          if (block.type === "text") text.settle(block.text);
          if (block.type === "thinking") thinking.settle(block.thinking);
          if (block.type === "tool_use" && block.name !== "AskUserQuestion") {
            addItem(id, { id: block.id, kind: "tool", ...describeTool(block.name, block.input, cwd), state: "running" });
          }
        }
      } else if (m.type === "user" && Array.isArray(m.message?.content)) {
        for (const block of m.message.content) {
          if (block.type !== "tool_result") continue;
          patchItem(
            id,
            (i) => i.id === block.tool_use_id && i.kind === "tool",
            (i) => ({ ...i, output: resultText(block.content).slice(0, 20_000), state: block.is_error ? "failed" : "done" }) as Item,
          );
        }
      } else if (m.type === "control_request" && m.request?.subtype === "can_use_tool") {
        const { tool_name: tool, input } = m.request;
        if (tool === "AskUserQuestion") addItem(id, { id: m.request_id, kind: "question", input, state: "open" });
        else addItem(id, { id: m.request_id, kind: "ask", tool, ...describeTool(tool, input, cwd), input, state: "open" });
        patchThread(id, () => ({ status: "waiting" }));
      } else if (m.type === "control_cancel_request") {
        patchItem(id, (i) => i.id === m.request_id, (i) => ({ ...i, state: "expired" }) as Item);
        patchThread(id, () => ({ status: "working" }));
      } else if (m.type === "result") {
        native.finish(run);
        const u = m.usage;
        if (u) spent({ fresh: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), reused: u.cache_read_input_tokens ?? 0, written: u.output_tokens ?? 0 });
        const failed = m.is_error || m.subtype !== "success";
        const reached = lastReply || before;
        if (!failed && reached && !fresh) patchThread(id, (t) => ({ at: { ...t.at, [agent.id]: reached } }));
        if (said) addItem(id, failed ? { id: uid(), kind: "error", text: said } : { id: uid(), kind: "text", text: said, agentId: agent.id });
        const last = threadById(id)?.items.at(-1);
        done(failed && last?.kind !== "error" ? resultText(m.result) || m.errors?.join("\n") || `${agent.name} stopped before finishing.` : undefined);
      }
    },
  };
}

function reply(run: string, requestId: string, response: Json) {
  return native.write(run, JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } }));
}

export async function answerAsk(run: string, threadId: string, item: Extract<Item, { kind: "ask" }>, allow: boolean) {
  await reply(run, item.id, allow ? { behavior: "allow", updatedInput: item.input } : { behavior: "deny", message: "The user said no to this. Ask what they would prefer." });
  patchItem(threadId, (i) => i.id === item.id, (i) => ({ ...i, state: allow ? "allowed" : "denied" }) as Item);
  patchThread(threadId, (t) => ({ status: "working", plan: item.tool === "ExitPlanMode" && allow ? false : t.plan }));
}

export async function answerQuestion(run: string, threadId: string, item: Extract<Item, { kind: "question" }>, answers: Record<string, string>) {
  await reply(run, item.id, { behavior: "allow", updatedInput: { ...item.input, answers } });
  patchItem(threadId, (i) => i.id === item.id, (i) => ({ ...i, state: "answered", answers }) as Item);
  patchThread(threadId, () => ({ status: "working" }));
}

export const readQuestions = (input: { questions?: Question[] }) => input.questions ?? [];

/** Codex reports commands wrapped in the shell that runs them. This is the part worth reading. */
function unwrap(command: string) {
  const inner = /^"?[^"]*(?:powershell|pwsh|bash|zsh|sh)(?:\.exe)?"?\s+(?:-NoProfile\s+)?-(?:Command|lc|c)\s+([\s\S]+)$/i.exec(command)?.[1];
  return inner?.replace(/^(['"])([\s\S]*)\1$/, "$2") ?? command;
}

/* ---- Codex: JSON lines out, message on standard input ---- */

function codex({ thread, agent, prompt, files, role, spent, done }: TurnContext): Turn {
  const { id, cwd } = thread;
  // The checker starts with a clear head, outside the conversation.
  const fresh = role === "check";
  let session = fresh ? undefined : thread.sessions[agent.id];
  // `codex exec` can't stop to ask, so its sandbox sets the limits instead.
  const sandbox = (role ? role === "plan" : thread.plan) || thread.mode === "ask" ? "read-only" : thread.mode === "full" ? "danger-full-access" : "workspace-write";
  // An imported chat carries on in a copy, so the one it came from stays as it is. It's let go of now:
  // if this fails, trying again tells the conversation so far instead.
  const from = session && thread.rewind?.[agent.id] ? session : undefined;
  if (from) patchThread(id, (t) => ({ sessions: without(t.sessions, agent.id), rewind: without(t.rewind, agent.id) }));
  const args = [...agent.args, "exec", ...(session ? [from ? "fork" : "resume", session] : []), "--json", "--skip-git-repo-check", "-c", `sandbox_mode=${sandbox}`, ...serverArgs(agent)];
  const model = thread.model || (agent.server && usualModel(agent));
  if (model) args.push("-m", model);
  const effort = effortFor(thread, agent);
  if (effort) args.push("-c", `model_reasoning_effort=${effort}`);
  for (const f of files) if (f.image) args.push(`--image=${f.path}`);
  args.push("-");
  const full = withFiles(prompt, pathsToMention(files));

  return {
    start: { args, input: session || fresh ? full : catchUp(thread, full), keepOpen: false, ...serverFor(agent) },
    line(raw) {
      const m = parse(raw);
      if (!m) return;
      if (m.type === "thread.started") {
        session = m.thread_id as string;
        // A copy's running total includes what the original used.
        const base = from && thread.counted?.[from];
        if (!fresh) patchThread(id, (t) => ({ sessions: { ...t.sessions, [agent.id]: m.thread_id }, ...(base && { counted: { ...t.counted, [m.thread_id]: base } }) }));
      }
      if (m.type === "turn.completed") {
        const u = m.usage;
        if (u && session) {
          const reused = u.cached_input_tokens ?? 0;
          const total = { fresh: (u.input_tokens ?? 0) - reused, reused, written: u.output_tokens ?? 0 };
          const seen = threadById(id)?.counted?.[session];
          const since = (k: keyof Tokens) => Math.max(0, total[k] - (seen?.[k] ?? 0));
          spent({ fresh: since("fresh"), reused: since("reused"), written: since("written") });
          const key = session;
          if (!fresh) patchThread(id, (t) => ({ counted: { ...t.counted, [key]: total } }));
        }
        done();
      }
      if (m.type === "turn.failed") done(m.error?.message ?? "Codex stopped before finishing.");

      const it = m.item;
      if (!it || !/^item\./.test(m.type)) return;
      const finished = m.type === "item.completed";
      const upsert = (item: Extract<Item, { kind: "tool" }>) => {
        if (threadById(id)?.items.some((i) => i.id === item.id)) patchItem(id, (i) => i.id === item.id, () => item);
        else addItem(id, item);
      };
      // Codex numbers items from zero on every turn, so the item count keeps the ids unique.
      const key = `${thread.items.length}:${it.id}`;
      const state = !finished ? "running" : it.status === "failed" || it.exit_code ? "failed" : "done";
      if (it.type === "agent_message" && finished) addItem(id, { id: key, kind: "text", text: it.text, agentId: agent.id });
      if (it.type === "reasoning" && finished) addItem(id, { id: key, kind: "thinking", text: it.text });
      if (it.type === "command_execution") upsert({ id: key, kind: "tool", label: "Run", detail: unwrap(it.command ?? ""), output: it.aggregated_output, state });
      if (it.type === "file_change") upsert({ id: key, kind: "tool", label: "Edit", detail: (it.changes ?? []).map((c: Json) => short(c.path, cwd)).join(", "), state });
      if (it.type === "mcp_tool_call") upsert({ id: key, kind: "tool", label: `${it.server} ${it.tool}`, detail: "", state });
      if (it.type === "web_search") upsert({ id: key, kind: "tool", label: "Search the web", detail: it.query ?? "", state });
      // With another provider's models, Codex remarks that it doesn't know them. They work all the same.
      if (it.type === "error" && finished && !(agent.server && /^(Configured service tier|Model metadata for)/.test(it.message))) addItem(id, { id: key, kind: "error", text: it.message });
    },
  };
}

/* ---- Anything else: whatever it prints is the reply ---- */

function plain({ thread, agent, prompt, files, role }: TurnContext): Turn {
  const text = live(thread.id, "text", agent.id);
  const viaArgs = agent.args.some((a) => a.includes("{prompt}"));
  const words = withFiles(prompt, files.map((f) => f.source ?? f.path));
  // Windows takes about 32,000 characters on a command line.
  const full = role === "check" ? words : catchUp(thread, words, viaArgs ? Math.min(24_000, 29_000 - words.length) : undefined);
  return {
    start: { args: [...(isAgy(agent) ? [...agyArgs(agent, thread.model, effortFor(thread, agent)), ...(role === "code" ? agyCoderArgs(agent) : [])] : []), ...agent.args.map((a) => a.replaceAll("{prompt}", full).replaceAll("{model}", thread.model))], input: viaArgs ? null : full, keepOpen: false },
    // eslint-disable-next-line no-control-regex
    line: (raw) => text.append(raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "") + "\n"),
  };
}

export const ADAPTERS = { claude, codex, text: plain };
