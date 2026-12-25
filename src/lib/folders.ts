import { sortThreads, threadById, uid, useStore } from "./store";
import type { Folder, Head } from "./types";

export const ROW = 36;
/** A small heading, with some room above it. */
const LABEL = 40;
/** Chats a folder shows before the rest are behind "Show more". */
const FEW = 5;

export type Entry =
  | { kind: "thread"; key: string; y: number; thread: Head; lane: number; folder?: string }
  /** A closed folder has one wire for everything inside. */
  | { kind: "folder"; key: string; y: number; folder: Folder; threads: Head[]; lane?: number; height: number }
  | { kind: "empty"; key: string; y: number; folder: string }
  | { kind: "more"; key: string; y: number; folder: string; hidden: number }
  | { kind: "label"; key: "pinned" | "rest"; y: number };

/** Folders made for a project only show while they have chats. */
export function visibleFolders(threads: Head[], folders: Folder[]) {
  const used = new Set(threads.filter((t) => !t.settled && !t.pinned).map((t) => t.folder));
  return folders.filter((f) => !f.projectId || used.has(f.id));
}

/** Where everything in the sidebar goes: pinned chats, then folders, then the rest. `opened` are the chats on screen, `full` the folders showing everything. */
export function layoutSidebar(threads: Head[], all: Folder[], opened: string[] = [], full: string[] = []) {
  const folders = visibleFolders(threads, all);
  const { open, settled } = sortThreads(threads);
  const known = new Set(folders.map((f) => f.id));
  const entries: Entry[] = [];
  let y = 0;
  // One cable for each agent, which its chats branch off.
  const cables: string[] = [];
  const laneOf = (t: Head) => (cables.includes(t.agentId) ? cables.indexOf(t.agentId) : cables.push(t.agentId) - 1);
  const add = (thread: Head, folder?: string) => {
    entries.push({ kind: "thread", key: thread.id, y, thread, lane: laneOf(thread), folder });
    y += ROW;
  };
  const label = (key: "pinned" | "rest") => {
    entries.push({ kind: "label", key, y });
    y += LABEL;
  };
  const pinned = open.filter((t) => t.pinned);
  if (pinned.length) label("pinned");
  pinned.forEach((t) => add(t));
  if (pinned.length && folders.length) y += 12;
  for (const folder of folders) {
    const inside = open.filter((t) => !t.pinned && t.folder === folder.id);
    const head: Entry = { kind: "folder", key: folder.id, y, folder, threads: inside, height: ROW };
    entries.push(head);
    y += ROW;
    if (folder.closed) {
      if (inside.length) head.lane = laneOf(inside[0]);
    } else {
      // Anything that's on screen or wants attention is never hidden.
      const shown = full.includes(folder.id) ? inside : inside.filter((t, i) => i < FEW || t.status !== "idle" || t.unread || opened.includes(t.id));
      shown.forEach((t) => add(t, folder.id));
      if (inside.length > FEW && (shown.length < inside.length || full.includes(folder.id))) {
        entries.push({ kind: "more", key: `${folder.id} more`, y, folder: folder.id, hidden: inside.length - shown.length });
        y += ROW;
      }
      if (!inside.length) {
        entries.push({ kind: "empty", key: `${folder.id} empty`, y, folder: folder.id });
        y += ROW;
      }
    }
    head.height = y - head.y;
  }
  const rest = open.filter((t) => !t.pinned && !(t.folder && known.has(t.folder)));
  // Also there with nothing under it, as the place to drop a chat that's leaving its folder.
  if (folders.length || rest.length) label("rest");
  rest.forEach((t) => add(t));
  return { entries, height: y, lanes: cables.length, settled };
}

const { getState: get, setState: set } = useStore;

export const patchFolder = (id: string, d: Partial<Folder>) => set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, ...d } : f)) }));

/** Makes a folder, with a chat in it if there's one, and lets its name be typed straight away. */
export function newFolder(threadId?: string) {
  const id = uid();
  set((s) => ({ folders: [{ id, name: "New folder" }, ...s.folders], renamingFolder: id, sidebar: true }));
  if (threadId) moveToFolder(threadId, id);
}

/** Chats in split view move together. */
export function moveToFolder(threadId: string, folder: string | undefined) {
  const group = threadById(threadId)?.group;
  set((s) => ({ threads: s.threads.map((t) => (t.id === threadId || (group && t.group === group) ? { ...t, folder, pinned: false } : t)) }));
}

/** The chats inside go back to the list. */
export function deleteFolder(id: string) {
  set((s) => ({ folders: s.folders.filter((f) => f.id !== id), threads: s.threads.map((t) => (t.folder === id ? { ...t, folder: undefined } : t)) }));
}

export function placeFolder(id: string, at: number) {
  set((s) => {
    const folder = s.folders.find((f) => f.id === id);
    const others = s.folders.filter((f) => f.id !== id);
    return folder ? { folders: [...others.slice(0, at), folder, ...others.slice(at)] } : {};
  });
}

export interface Drag { kind: "thread" | "folder"; id: string; label: string; x: number; y: number; /** The folder it's over, or "" for the list below them. */ over: string | null }

/** Picks something in the sidebar up once the mouse moves far enough. Until then it's still a click. */
export function startDrag(e: React.PointerEvent, kind: Drag["kind"], id: string, label: string) {
  if (e.button !== 0 || (e.target as Element).closest("input, [aria-haspopup]")) return;
  const from = { x: e.clientX, y: e.clientY };
  let dragging = false;
  const move = (e: PointerEvent) => {
    if (!dragging && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
    dragging = true;
    document.documentElement.style.cursor = "grabbing";
    const list = document.querySelector("[data-threads]");
    const box = list?.getBoundingClientRect();
    if (box && e.clientY < box.top + 28) list!.scrollTop -= 10;
    else if (box && e.clientY > box.bottom - 28) list!.scrollTop += 10;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
    set({ drag: { kind, id, label, x: e.clientX, y: e.clientY, over: kind === "folder" && !over ? null : over } });
  };
  const end = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", end);
    removeEventListener("blur", end);
    removeEventListener("keydown", keys, true);
    document.documentElement.style.cursor = "";
    set({ drag: null });
  };
  const up = () => {
    const { drag, folders } = get();
    end();
    if (!dragging) return;
    // Letting go also counts as a click on whatever is under the mouse.
    const swallow = (e: MouseEvent) => (e.stopPropagation(), e.preventDefault());
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, true));
    if (!drag || drag.over === null) return;
    if (kind === "thread") moveToFolder(id, drag.over || undefined);
    else if (drag.over !== id) placeFolder(id, folders.findIndex((f) => f.id === drag.over));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !dragging) return;
    e.preventDefault();
    e.stopPropagation();
    end();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", end);
  addEventListener("blur", end);
  addEventListener("keydown", keys, true);
}
