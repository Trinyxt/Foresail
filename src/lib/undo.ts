import { native, type Undo } from "./native";
import { isRemote } from "./places";
import { fileIn, othersOf, partsOf } from "./spaces";
import { addItem, patchItem, threadById, uid } from "./store";
import type { Item, Save, Thread } from "./types";

/** Snapshots in one folder are taken one after another, in the order they were asked for. */
const lines = new Map<string, Promise<unknown>>();
function inLine<T>(cwd: string, job: () => Promise<T>): Promise<T> {
  const mine = (lines.get(cwd) ?? Promise.resolve()).then(job);
  lines.set(cwd, mine.catch(() => {}));
  return mine;
}
/** The same for all of a chat's folders. Always in one order, so two chats can't each wait for the other. */
const inLines = <T>(thread: Thread, job: () => Promise<T>) => partsOf(thread).map((p) => p.path).sort().reduceRight<() => Promise<T>>((next, path) => () => inLine(path, next), job)();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const setSaves = (threadId: string, itemId: string, change: (saves: Save[]) => Save[]) =>
  patchItem(threadId, (i) => i.id === itemId && i.kind === "user", (i) => ({ ...i, saves: change((i.kind === "user" && i.saves) || []) }) as Item);

/** Remembers how the files are before an agent starts on a message. The returned function does the same once it's done. */
export function watchFiles(threadId: string, itemId: string, folders: string[]) {
  if (isRemote(folders[0])) return { ready: Promise.resolve(), done: async () => {} };
  const mine: Save[] = [];
  const ready = (async () => {
    mine.push(...((await look(folders)) ?? []));
    if (mine.length) setSaves(threadId, itemId, (saves) => [...saves, ...mine]);
  })();
  const done = async (stopped: boolean) => {
    await ready;
    if (!mine.length) return;
    // An agent that was cut off may still be finishing a file.
    if (stopped) await sleep(500);
    const now = await look(folders);
    setSaves(threadId, itemId, (saves) => saves.map((s, n) => (n >= saves.length - mine.length && !s.after ? { ...s, after: now?.find((l) => l.root === s.root)?.before } : s)));
  };
  return { ready, done };
}

/** How the files are right now, or nothing if that can't be told. Folders in one repository share a snapshot. */
export async function look(folders: string[]): Promise<Save[] | undefined> {
  if (isRemote(folders[0])) return;
  const all: Save[] = [];
  for (const cwd of folders) {
    const seen = await inLine(cwd, () => native.snapshot(cwd)).catch((e) => void console.info("Can't keep track of this folder:", e));
    if (seen && !all.some((s) => s.root === seen.root)) all.push({ root: seen.root, before: seen.id });
  }
  return all.length ? all : undefined;
}

/** Which files changed between two looks. */
export async function changedBetween(cwd: string, before: Save[] | undefined, after: Save[] | undefined): Promise<{ files: string[]; saves: Save[] } | undefined> {
  const pairs = (before ?? []).flatMap((b) => { const a = after?.find((x) => x.root === b.root); return a ? [{ root: b.root, before: b.before, after: a.before }] : []; });
  const seen = await Promise.all(pairs.map(async (save) => ({ save, files: await native.filesChanged(save).catch(() => undefined) })));
  const known = seen.filter((s) => s.files);
  if (!known.length) return;
  const changed = known.filter((s) => s.files!.length);
  return { files: known.flatMap((s) => s.files!.map((f) => fileIn(cwd, s.save.root, f))), saves: (changed.length ? changed : known).map((s) => s.save) };
}

/** The changed lines of all of them, unless there are too many. */
export async function linesIn(saves: Save[], most: number) {
  const all = await Promise.all(saves.map((s) => native.linesChanged(s, most)));
  if (all.some((l) => l === null)) return null;
  const text = saves.length > 1 ? saves.map((s, i) => `In ${s.root}:\n${all[i]}`).join("\n\n") : (all[0] ?? "");
  return text.length > most ? null : text;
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
  return inLines(thread, () => native.undoPlan(savesFrom(threadById(threadId)?.items ?? [], itemId)));
}

export async function applyUndo(threadId: string, itemId: string, files: Undo[]) {
  const thread = threadById(threadId)!;
  const item = thread.items.find((i) => i.id === itemId);
  const saves = savesFrom(thread.items, itemId);
  const apply = async (saves: Save[], files: Undo[]) => native.undoApply(saves, files.map(({ root, path, now }) => ({ root, path, now })));
  const { turns, done, failed } = await inLines(thread, async () => {
    if (!othersOf(thread).length) return apply(saves, files);
    // Each folder by itself, so it's clear which one a file is in, and what worked is remembered when another one doesn't.
    const all = await Promise.all([...new Set(files.map((f) => f.root))].map(async (root) => {
      const mine = files.filter((f) => f.root === root);
      const name = (f: string) => fileIn(thread.cwd, root, f);
      const did = await apply(saves.filter((s) => s.root === root), mine).catch((e) => (console.error("Couldn't undo in", root, e), { turns: [], done: [], failed: mine.map((f) => f.path) }));
      return { turns: did.turns, done: did.done.map(name), failed: did.failed.map(name) };
    }));
    return { turns: all.flatMap((a) => a.turns), done: all.flatMap((a) => a.done), failed: all.flatMap((a) => a.failed) };
  });
  if (!done.length) throw new Error("Nothing was changed. The files are open in another program, or were just edited again.");
  if (item?.kind === "undo" || item?.kind === "kept") patchItem(threadId, (i) => i.id === itemId, (i) => ({ ...i, reversed: true }) as Item);
  addItem(threadId, { id: uid(), kind: "undo", redo: item?.kind === "undo" && !item.redo, ...((item?.kind === "kept" || (item?.kind === "undo" && item.apart)) && { apart: true }), files: done, ...(failed.length && { failed }), saves: turns });
}

/** Tells the agent about files that moved under it, with its next message. */
export const undoNote = (item: Extract<Item, { kind: "undo" }>) =>
  `${item.redo ? "I put your changes to these files back in" : "I undid your changes to these files, so they no longer hold what you wrote"}. Read them again before relying on them:\n${item.files.slice(0, 50).map((f) => `- ${f}`).join("\n")}${item.files.length > 50 ? `\n- and ${item.files.length - 50} more` : ""}\n\n`;
