/** Subagents: agents an agent starts to do part of its work. Each keeps its own steps, and can start more of its own. */
import { patchThread, threadById } from "./store";
import type { Item } from "./types";

export type Helper = Extract<Item, { kind: "helper" }>;

/** Where the current turn began. What was said while the agent worked belongs to it. */
export const lastAsk = (items: Item[]) => items.findLastIndex((i) => i.kind === "user" && !i.steer);

/** Every item, with the steps of subagents after the one that took them. */
export const everyStep = (items: Item[]): Item[] => items.flatMap((i) => (i.kind === "helper" ? [i, ...everyStep(i.steps)] : [i]));

export const findHelper = (threadId: string, match: (h: Helper) => boolean) =>
  everyStep(threadById(threadId)?.items ?? []).find((i): i is Helper => i.kind === "helper" && match(i));

/** Changes one item, however deep it is. The rest stay the same objects, so they aren't drawn again. */
export function patchDeep(threadId: string, id: string, fn: (i: Item) => Item) {
  const within = (items: Item[]): Item[] => {
    let changed = false;
    const next = items.map((i) => {
      if (i.id === id) return (changed = true), fn(i);
      if (i.kind !== "helper") return i;
      const steps = within(i.steps);
      return steps === i.steps ? i : ((changed = true), { ...i, steps });
    });
    return changed ? next : items;
  };
  patchThread(threadId, (t) => ({ items: within(t.items) }));
}

export const patchHelper = (threadId: string, id: string, fn: (h: Helper) => Partial<Helper>) =>
  patchDeep(threadId, id, (i) => (i.kind === "helper" ? { ...i, ...fn(i) } : i));

export const addStep = (threadId: string, id: string, step: Item) => patchHelper(threadId, id, (h) => ({ steps: [...h.steps, step] }));

export const took = (h: Helper) => Math.max(0, Math.round((Date.now() - h.startedAt) / 1000));
/** What it reported back. Usually the last thing it wrote. */
export const wrote = (h: Helper) => h.steps.some((s) => s.kind === "text");

/** A subagent and the one that started it, if that wasn't the chat's own agent. */
export interface Placed { helper: Helper; parent?: Helper }
const placed = new WeakMap<Item[], Placed[]>();
const NONE: Placed[] = [];
/** Every subagent in a chat, in the order they were started. Kept, since the same chat is looked at many times over. */
export function helpersIn(items: Item[] | undefined): Placed[] {
  if (!items) return NONE;
  const within = (list: Item[], parent?: Helper): Placed[] => list.flatMap((i) => (i.kind === "helper" ? [{ helper: i, parent }, ...within(i.steps, i)] : []));
  if (!placed.has(items)) placed.set(items, within(items));
  return placed.get(items)!;
}

/** What one is up to right now, or what came of it. */
export function doing(h: Helper) {
  const text = h.steps.findLast((s) => s.kind === "text")?.text;
  if (h.state !== "running") return plain(text ?? h.reply ?? "");
  const last = h.steps.at(-1);
  if (!last) return "Starting";
  if (last.kind === "tool") return `${last.label} ${last.detail}`;
  if (last.kind === "helper") return last.state === "running" ? `Waiting for ${last.task || "a subagent"}` : "Thinking";
  return last.kind === "text" ? plain(last.text) : "Thinking";
}
/** Without the marks for bold, code and headings, for places that show a line of it. */
const plain = (text: string) => text.slice(0, 400).replace(/[*`]|^#+ /gm, "").trim();
