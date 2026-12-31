/** What a phone can have done. */
import { answerAsk, answerQuestion, stopHelper } from "./adapters";
import { chosen } from "./auto";
import { effortsOf, problemWith, readyAt } from "./catalog";
import { attachFile } from "./files";
import { findHelper } from "./helpers";
import { native } from "./native";
import { expand } from "./prompts";
import { chatOf, commandsOf, offered } from "./remoteLook";
import { cut } from "./remoteSlim";
import { allowMore, askAside, canContinue, canSendNow, carryOnNow, continueTurn, decidePlan, deleteThreads, runOf, sendNow, sendQueued, sendToMain, sendTyped, shellOf, startThreads, stop } from "./runner";
import { changesOf } from "./spaces";
import { archive, familyOf, patchThread, useStore } from "./store";
import { MODES, type Attachment, type Thread } from "./types";
import type { FromPhone, Settable } from "./wire";

type Asked = Extract<FromPhone, { n: string }>;

/* ---- Files from a phone ---- */

const PARTS = 60;
const coming = new Map<string, { parts: string[]; name: string; type: string }>();
const arrived = new Map<string, Attachment>();

async function take(m: Extract<Asked, { t: "file" }>) {
  const { part, of } = m;
  if (!(Number.isInteger(of) && of > 0 && of <= PARTS && Number.isInteger(part) && part >= 0 && part < of) || typeof m.data !== "string") throw new Error("That file is too big. 20 MB is the most.");
  const key = String(m.key).slice(0, 40);
  const file = coming.get(key) ?? { parts: [], name: String(m.name).replace(/[\\/]/g, "-").slice(0, 120) || "file", type: String(m.type) };
  coming.set(key, file);
  // One that never finishes is let go of.
  if (coming.size > 20) coming.delete(coming.keys().next().value!);
  file.parts[part] = m.data;
  if (file.parts.filter((p) => p !== undefined).length < of) return;
  coming.delete(key);
  const bytes = Uint8Array.from(atob(file.parts.join("")), (c) => c.charCodeAt(0));
  arrived.set(key, await attachFile(new File([bytes], file.name, { type: file.type })));
  if (arrived.size > 100) arrived.delete(arrived.keys().next().value!);
}

const filesFor = (keys: string[] = []) => keys.map((k) => {
  const file = arrived.get(k);
  if (!file) throw new Error("A file didn't make it to the PC. Attach it again.");
  return file;
});

/* ---- Settings of a chat ---- */

function modelFor(agentId: string, model: string, path?: string) {
  const { agents, catalogs, draft } = useStore.getState();
  const agent = agents.find((a) => a.id === agentId);
  if (!agent || problemWith(agent, readyAt(useStore.getState(), path))) throw new Error("That agent isn't ready on the PC.");
  if (!offered(agent, catalogs, draft.models[agent.id]).some((o) => o.id === model)) throw new Error("That model isn't offered any more. Pick another.");
  return agent;
}
const modeOf = (mode: string) => {
  const found = MODES.find((m) => m.id === mode);
  if (!found) throw new Error("There's no such permission.");
  return found.id;
};

function set(thread: Thread, to: Settable) {
  const now: Partial<Thread> = {};
  if (to.title !== undefined) {
    const title = String(to.title).trim().split("\n")[0].slice(0, 200);
    if (!title) throw new Error("A chat needs a name.");
    Object.assign(now, { title, titled: true });
  }
  if (to.model !== undefined) {
    const agent = modelFor(to.agentId ?? thread.agentId, to.model, thread.cwd);
    Object.assign(now, { agentId: agent.id, ...chosen(to.model) });
  }
  if (to.effort !== undefined) {
    const { agents, catalogs } = useStore.getState();
    if (to.effort && !effortsOf(agents.find((a) => a.id === thread.agentId), thread.model, catalogs).includes(to.effort)) throw new Error("This model doesn't have that effort.");
    now.effort = to.effort;
  }
  if (to.mode !== undefined) now.mode = modeOf(to.mode);
  if (to.plan !== undefined) now.plan = to.plan === true;
  if (to.pinned !== undefined) now.pinned = to.pinned === true;
  if (Object.keys(now).length) patchThread(thread.id, () => now);
  if (to.settled !== undefined) archive(thread.id, to.settled === true);
}

/** Commits everything that changed, in each of the chat's folders. */
async function commit(thread: Thread, message: string) {
  if (!message.trim()) throw new Error("Say what changed first.");
  if (thread.status === "working") throw new Error("Wait until the agent is done.");
  const parts = (await changesOf(thread)).filter((c) => c.changes.length);
  if (!parts.length) throw new Error("There's nothing to commit.");
  for (const { part } of parts) await native.commit(part.path, message.trim());
}

/** Does what the phone asked. Resolves with the new chat, if there is one. */
export async function carryOut(m: Asked): Promise<string | void> {
  if (m.t === "file") return take(m);
  if (m.t === "send" || m.t === "new") {
    const text = String(m.text).trim();
    const files = filesFor(m.files);
    if (!text && !files.length) throw new Error("There's nothing to send.");
    if (shellOf(text)) throw new Error("Terminal commands only work on the PC.");
    const message = expand(text, useStore.getState().settings.goalMaxRounds);
    if (m.t === "new") {
      const { projects, draft, catalogs } = useStore.getState();
      const project = projects.find((p) => p.id === m.projectId);
      if (m.projectId && !project) throw new Error("That project isn't in Foresail any more.");
      const model = m.model ?? draft.models[m.agentId] ?? "";
      const agent = modelFor(m.agentId, model, project?.path);
      const effort = m.effort && effortsOf(agent, model, catalogs).includes(m.effort) ? m.effort : "";
      const [id] = await startThreads(message?.display ?? text, files, { models: { [agent.id]: model }, ...(m.effort !== undefined && { efforts: { [agent.id]: effort } }), projectId: m.projectId, agentIds: [agent.id], team: false, worktree: m.worktree === true, plan: m.plan === true, ...(m.mode && { mode: modeOf(m.mode) }) }, message ? () => message : undefined);
      return id;
    }
    const thread = chatOf(m.id);
    const [, name, rest = ""] = /^\/(\S+)\s*([\s\S]*)$/.exec(text) ?? [];
    if (name === "btw") return void askAside(thread.id, rest.trim(), true);
    if (message && !(files.length === 0 && name === "compact")) return sendTyped(thread.id, message.text, files, message);
    const command = name && commandsOf(thread).find((c) => c.name === name);
    if (command && command.run) return void (await command.run(rest, files));
    return sendTyped(thread.id, text, files);
  }
  const thread = chatOf((m as { id: string }).id);
  switch (m.t) {
    case "stop": return stop(thread.id);
    case "set": return set(thread, m.to ?? {});
    case "delete": return deleteThreads(familyOf(thread.id));
    case "commit": return commit(thread, String(m.message));
    case "aside":
      if (!String(m.text).trim()) throw new Error("There's nothing to ask.");
      return void askAside(thread.id, m.text.trim(), true);
    case "pass": return sendToMain(thread.id, m.item);
    case "go":
      if (runOf(thread.id)) return;
      if (thread.limited) return carryOnNow(thread.id);
      if (thread.capped) return allowMore(thread.id, thread.capped.most);
      return canContinue(thread) ? continueTurn(thread.id) : sendQueued(thread.id);
    case "queue": {
      // It may have been sent, or another put in front, since the phone last heard.
      const waits = thread.queue[m.at];
      if (!waits || cut(waits.display ?? waits.text, 500) !== m.text) throw new Error("That message has been sent already.");
      if (!m.now) return patchThread(thread.id, (t) => ({ queue: t.queue.filter((q) => q !== waits) }));
      return runOf(thread.id) ? (canSendNow(thread.id, waits) ? sendNow(thread.id, waits) : undefined) : sendQueued(thread.id);
    }
  }
  const run = runOf(thread.id);
  if (m.t === "stopHelper") {
    const helper = findHelper(thread.id, (h) => h.id === m.item);
    if (!run || helper?.state !== "running" || !helper.taskId) throw new Error("This subagent has finished already.");
    return stopHelper(run, helper);
  }
  if (m.t !== "answer" && m.t !== "reply") throw new Error("Foresail on the PC doesn't know how to do that.");
  const item = thread.items.find((i) => i.id === m.item);
  if (!run || !item || !("state" in item) || item.state !== "open") throw new Error("This has been answered already, or the agent has stopped.");
  if (m.t === "answer" && item.kind === "ask") {
    if (item.tool !== "TeamPlan") await answerAsk(run, thread.id, item, m.allow === true);
    else if (!decidePlan(thread.id, m.allow === true)) throw new Error("This task has already ended.");
  } else if (m.t === "reply" && item.kind === "question") await answerQuestion(run, thread.id, item, Object.fromEntries(Object.entries(m.answers).map(([q, a]) => [q, String(a)])));
}
