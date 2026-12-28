import { native, type Undo } from "./native";
import { isRemote } from "./places";
import { addItem, patchItem, threadById, uid } from "./store";
import type { Item, Save, Thread } from "./types";

/** Snapshots in one folder are taken one after another, in the order they were asked for. */
const lines = new Map<string, Promise<unknown>>();
function inLine<T>(cwd: string, job: () => Promise<T>): Promise<T> {
  const mine = (lines.get(cwd) ?? Promise.resolve()).then(job);
  lines.set(cwd, mine.catch(() => {}));
  return mine;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const setSaves = (threadId: string, itemId: string, change: (saves: Save[]) => Save[]) =>
  patchItem(threadId, (i) => i.id === itemId && i.kind === "user", (i) => ({ ...i, saves: change((i.kind === "user" && i.saves) || []) }) as Item);

/** Remembers how the files are before an agent starts on a message. The returned function does the same once it's done. */
export function watchFiles(threadId: string, itemId: string, cwd: string) {
  if (isRemote(cwd)) return { ready: Promise.resolve(), done: async () => {} };
  let before: string | undefined;
  const ready = inLine(cwd, async () => {
    const { root, id } = await native.snapshot(cwd);
    before = id;
    setSaves(threadId, itemId, (saves) => [...saves, { root, before: id }]);
  }).catch((e) => console.info("No undo for this message:", e));
  const done = (stopped: boolean) =>
    inLine(cwd, async () => {
      if (!before) return;
      // An agent that was cut off may still be finishing a file.
      if (stopped) await sleep(500);
      const { id } = await native.snapshot(cwd);
      setSaves(threadId, itemId, (saves) => saves.map((s, n) => (n === saves.length - 1 && !s.after ? { ...s, after: id } : s)));
    }).catch((e) => console.info("Couldn't see what changed:", e));
  return { ready, done };
}

/** How the files are right now, or nothing if that can't be told. */
export const look = async (cwd: string) => isRemote(cwd) ? undefined : inLine(cwd, () => native.snapshot(cwd)).catch(() => undefined);

/** Which files changed between two looks. */
export async function changedBetween(before: Save | undefined, after: { id: string } | undefined): Promise<{ files: string[]; save: Save } | undefined> {
  if (!before || !after) return;
  const save = { root: before.root, before: before.before, after: after.id };
  const files = await native.filesChanged(save).catch(() => undefined);
  return files && { files, save };
}

/** The checker's own changes are left out, because the message's snapshots have them already. So is anything done outside this chat's copy. */
export const savesOf = (items: Item[]) => items.flatMap((i) => ((i.kind === "user" || (i.kind === "undo" && !i.apart)) && i.saves) || []);

/** The snapshots an undo needs: from a message on, or just those of a check or an earlier undo. */
export function savesFrom(items: Item[], itemId: string) {
  const at = items.findIndex((i) => i.id === itemId);
  if (at < 0) return [];
  const item = items[at];
  if (item.kind === "step" || item.kind === "kept" || item.kind === "undo") return item.saves ?? [];
  return savesOf(items.slice(at));
}

export function canUndo(thread: Thread | undefined, itemId: string) {
  if (!thread || thread.status === "working" || thread.status === "waiting") return false;
  const item = thread.items.find((i) => i.id === itemId);
  if ((item?.kind !== "user" && item?.kind !== "step" && item?.kind !== "kept") || !item.saves?.length) return false;
  return savesFrom(thread.items, itemId).some((s) => s.before !== s.after);
}

export function planUndo(threadId: string, itemId: string) {
  const thread = threadById(threadId)!;
  return inLine(thread.cwd, () => native.undoPlan(savesFrom(threadById(threadId)?.items ?? [], itemId)));
}

export async function applyUndo(threadId: string, itemId: string, files: Undo[]) {
  const thread = threadById(threadId)!;
  const item = thread.items.find((i) => i.id === itemId);
  const { turns, done, failed } = await inLine(thread.cwd, () => native.undoApply(savesFrom(thread.items, itemId), files.map(({ root, path, now }) => ({ root, path, now }))));
  if (!done.length) throw new Error("Nothing was changed. The files are open in another program, or were just edited again.");
  if (item?.kind === "undo" || item?.kind === "kept") patchItem(threadId, (i) => i.id === itemId, (i) => ({ ...i, reversed: true }) as Item);
  addItem(threadId, { id: uid(), kind: "undo", redo: item?.kind === "undo" && !item.redo, ...((item?.kind === "kept" || (item?.kind === "undo" && item.apart)) && { apart: true }), files: done, ...(failed.length && { failed }), saves: turns });
}

/** Tells the agent about files that moved under it, with its next message. */
export const undoNote = (item: Extract<Item, { kind: "undo" }>) =>
  `${item.redo ? "I put your changes to these files back in" : "I undid your changes to these files, so they no longer hold what you wrote"}. Read them again before relying on them:\n${item.files.slice(0, 50).map((f) => `- ${f}`).join("\n")}${item.files.length > 50 ? `\n- and ${item.files.length - 50} more` : ""}\n\n`;
