/** What of a conversation goes to a phone. */
import { stuckText } from "./stuck";
import type { Item } from "./types";
import { totalOf } from "./usage";
import type { Slim } from "./wire";

export const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);

const CHECKED = { running: "Running the checks", done: "Checks passed", failed: "Checks failed", stopped: "Checks not finished" };
const slimmed = new WeakMap<Item, Slim | null>();
/** Steps of a subagent that are sent, counted from its last one. */
const STEPS = 30;
/** Only what's shown. Keys, sessions and snapshots stay here, and what tools printed is only sent when it's opened. */
export function slim(i: Item, depth = 0): Slim | null {
  const { id } = i;
  switch (i.kind) {
    case "user": {
      // A page from before notes had a look of their own shows all of it.
      const said = i.from ? `From "${i.from.title}":\n\n` : i.aside ? "From the side chat:\n\n" : "";
      return { id, kind: i.kind, text: cut(said + i.text, 20_000), ...(said && { note: i.from ? `${i.from.report ? "Reply from" : "From"} ${i.from.title}` : "From the side chat", skip: said.length }), ...(i.files && { files: i.files.map((f) => f.name), shots: i.files.flatMap((f, n) => (f.image ? [n] : [])) }) };
    }
    case "thinking": return { id, kind: i.kind, text: cut(i.text, 20_000), live: i.live };
    case "aside": return { id, kind: i.kind, question: cut(i.question, 4000), answer: cut(i.answer ?? "", 20_000), state: i.state, sent: !!i.sent };
    case "text": return { id, kind: i.kind, text: cut(i.text, 40_000), agentId: i.agentId, live: i.live };
    case "tool": return { id, kind: i.kind, label: i.label, detail: cut(i.detail, 300), state: i.state, ...((i.output || i.detail.length > 300) && { more: true }), ...(i.picture && { picture: true }) };
    case "helper": {
      const most = depth ? 6 : STEPS;
      const steps = depth > 2 ? [] : i.steps.slice(-most).flatMap((s) => slim(s.kind === "text" ? { ...s, text: cut(s.text, 4000) } : s, depth + 1) ?? []);
      return { id, kind: i.kind, task: cut(i.task, 200), type: i.type, state: i.state, startedAt: i.startedAt, seconds: i.seconds, stoppable: !!i.taskId, steps, before: Math.max(0, i.steps.length - most), ...(i.reply && { reply: cut(i.reply, 4000) }) };
    }
    case "ask": return { id, kind: i.kind, helper: i.helper, tool: i.tool, label: i.label, detail: cut(i.detail, 12_000), state: i.state };
    case "question": return { id, kind: i.kind, questions: i.input.questions ?? [], state: i.state, answers: i.answers };
    case "stuck": return { id, kind: "text", text: stuckText(i), agentId: "" };
    case "review": return { id, kind: "text", text: `**Second opinion from ${i.model}**\n\n${i.state === "running" ? "Looking at the changes." : i.state === "stopped" ? "Stopped." : cut(i.text, 20_000)}`, agentId: i.agentId };
    case "error": return { id, kind: i.kind, text: cut(i.text, 4000) };
    case "step": return { id, kind: i.kind, role: i.role, model: i.model, fixing: i.fixing, answered: i.answered, state: i.state, verdict: i.verdict };
    case "shell": return { id, kind: i.kind, command: i.check ? `${CHECKED[i.state]}: ${cut(i.command, 500)}` : cut(i.command, 500), output: i.check && i.state === "done" ? "" : i.output.slice(-2000), state: i.state };
    case "undo": return { id, kind: i.kind, redo: i.redo, files: i.files.length };
    case "kept": return { id, kind: i.kind, project: i.project, files: i.files.length };
    case "end": return { id, kind: i.kind, seconds: i.seconds, stopped: i.stopped, capped: i.capped, ...(i.tokens && { tokens: totalOf(i.tokens) }) };
    default: return null;
  }
}

/** The end of a conversation, kept under what fits in one message. */
export function tail(items: Item[], count: number, most = 300_000) {
  const shown: Slim[] = [];
  let size = 0;
  let at = items.length - 1;
  for (; at >= 0 && shown.length < count; at--) {
    const item = items[at];
    if (!slimmed.has(item)) slimmed.set(item, slim(item));
    const s = slimmed.get(item);
    if (!s) continue;
    size += JSON.stringify(s).length;
    if (size > most && shown.length) break;
    shown.unshift(s);
  }
  return { shown, earlier: at >= 0 && size <= most };
}
