/** Picks the cheapest model that can do the job. It's settled once for each chat, because changing models means reading the whole chat again at full price. */
import { modelsOf } from "./catalog";
import { claudeArgs } from "./claude";
import { native } from "./native";
import { serverArgs, serverFor } from "./providers";
import { runThrough } from "./runner";
import { addItem, patchThread, threadById, uid, useStore } from "./store";
import type { Agent, Catalog, Thread, Tokens } from "./types";

type Json = any;

/** What it's called where a model is picked. */
export const AUTO = "auto";

export type Work = "easy" | "medium" | "hard";
export const WORK: { id: Work; name: string; hint: string }[] = [
  { id: "easy", name: "Easy", hint: "Small changes, questions, running things" },
  { id: "medium", name: "Everyday", hint: "Most features and fixes" },
  { id: "hard", name: "Hard", hint: "Tricky bugs, big changes, design" },
];

const LIKELY: Record<Work, RegExp> = { easy: /(^|[-/])(haiku|luna)\b|[-/]gpt-[\d.]+-mini\b/i, medium: /(^|[-/])(sonnet|sol)\b/i, hard: /(^|[-/])(opus|astra)\b/i };

/** Which model does which kind of work. Empty where none is known. */
export function modelFor(agent: Agent, work: Work, catalogs: Record<string, Catalog> = useStore.getState().catalogs): string {
  const all = modelsOf(agent, catalogs).filter((m) => m.id);
  const picked = useStore.getState().settings.autoModels[agent.id]?.[work];
  if (picked && all.some((m) => m.id === picked)) return picked;
  // The newest of its kind comes first in what agents report.
  return (all.find((m) => !m.older && LIKELY[work].test(m.id)) ?? all.find((m) => LIKELY[work].test(m.id)))?.id ?? "";
}

/** It takes at least two models to choose from, and an agent that takes one by name. */
export const canAuto = (agent: Agent | undefined, catalogs = useStore.getState().catalogs) =>
  !!agent && agent.driver !== "text" && new Set(WORK.map((w) => modelFor(agent, w.id, catalogs)).filter(Boolean)).size > 1;

const ASK = `Sort a request to a coding agent by how strong a model it needs.
easy: a question, running or looking something up, or a clear change in one or two places.
medium: an ordinary feature, or a bug in one part of the project, even if its cause isn't known yet.
hard: only for work that ordinary care isn't enough for, like bugs that come and go, crashes or slowness without a clue, a change across much of a project, designing how something big should work, or anything to do with security, money or losing data.
If you're between two, pick the easier one: it moves up by itself when it gets stuck. The request is between the lines. Don't do it or answer it. Reply with only one word: easy, medium or hard.`;

const wordIn = (text: unknown) => /\b(easy|medium|hard)\b/i.exec(String(text ?? ""))?.[1].toLowerCase() as Work | undefined;

/** Asks the cheapest model how hard something is. Medium when it can't say. */
async function sort(agent: Agent, request: string): Promise<{ work: Work; tokens?: Tokens }> {
  const model = modelFor(agent, "easy") || modelFor(agent, "medium");
  const about = `-----\n${request.length > 4000 ? `${request.slice(0, 3000)}\n…\n${request.slice(-1000)}` : request}\n-----`;
  const cwd = await native.dataDir();
  if (agent.driver === "claude") {
    const { said } = await runThrough({ command: agent.command, cwd, input: about, args: [...claudeArgs(agent), "-p", "--output-format", "json", "--strict-mcp-config", "--tools", "", "--no-session-persistence", "--model", model, "--system-prompt", ASK.replace(/\n/g, " ")], ...serverFor(agent, model) }, 20_000);
    const all = said.split("\n").flatMap((l): Json[] => { try { return [JSON.parse(l)].flat(); } catch { return []; } });
    const end = all.findLast((m) => m?.type === "result");
    const u = end?.usage;
    return { work: wordIn(end?.result) ?? "medium", ...(u && { tokens: { fresh: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), reused: u.cache_read_input_tokens ?? 0, written: u.output_tokens ?? 0 } }) };
  }
  const { said } = await runThrough({ command: agent.command, cwd, input: `${ASK}\n\n${about}`, args: [...agent.args, "exec", "--ephemeral", "--json", "--skip-git-repo-check", "-c", "sandbox_mode=read-only", "-c", "features.shell_tool=false", "-c", "model_reasoning_effort=low", ...serverArgs(agent), "-m", model, "-"], ...serverFor(agent) }, 25_000);
  const all = said.split("\n").flatMap((l): Json[] => { try { return [JSON.parse(l)]; } catch { return []; } });
  const u = all.findLast((m) => m?.type === "turn.completed")?.usage;
  const reused = u?.cached_input_tokens ?? 0;
  return { work: wordIn(all.findLast((m) => m?.type === "item.completed" && m.item?.type === "agent_message")?.item.text) ?? "medium", ...(u && { tokens: { fresh: (u.input_tokens ?? 0) - reused, reused, written: u.output_tokens ?? 0 } }) };
}

const NEXT: Record<Work, Work | undefined> = { easy: "medium", medium: "hard", hard: undefined };

/** Settles on a model for a chat. Gives back what asking took. */
export async function pickModel(threadId: string, agent: Agent, request: string): Promise<Tokens | undefined> {
  const { work, tokens } = await sort(agent, request).catch((): { work: Work; tokens?: Tokens } => ({ work: "medium" }));
  const thread = threadById(threadId);
  // Someone may have picked one by hand meanwhile.
  if (thread?.auto && !thread.model && thread.agentId === agent.id) patchThread(threadId, () => ({ model: modelFor(agent, work) || modelFor(agent, "hard") || modelFor(agent, "medium"), work }));
  return tokens;
}

/** Moves a chat up to a stronger model when the one it has isn't getting there. */
export function stepUp(threadId: string, why: string) {
  const thread = threadById(threadId);
  const agent = useStore.getState().agents.find((a) => a.id === thread?.agentId);
  if (!thread?.auto || !thread.model || thread.team || !agent) return;
  for (let work = NEXT[thread.work ?? "hard"]; work; work = NEXT[work]) {
    const model = modelFor(agent, work);
    if (!model || model === thread.model) continue;
    const name = modelsOf(agent, useStore.getState().catalogs).find((m) => m.id === model)?.name ?? model;
    patchThread(threadId, () => ({ model, work }));
    return addItem(threadId, { id: uid(), kind: "text", agentId: agent.id, text: `Moved up to ${name}, because ${why}.` });
  }
}

/** What a chat is set to when a model is picked for it. */
export const chosen = (model: string): Pick<Thread, "model" | "auto" | "work"> => (model === AUTO ? { model: "", auto: true, work: undefined } : { model, auto: undefined, work: undefined });

export const pickedOf = (t: Pick<Thread, "model" | "auto">) => (t.auto ? AUTO : t.model);

/** What's shown for it. */
export function autoName(model: string, agent: Agent | undefined, catalogs: Record<string, Catalog>) {
  const name = model && modelsOf(agent, catalogs).find((m) => m.id === model)?.name;
  return name ? `Automatic, ${name}` : "Automatic";
}
