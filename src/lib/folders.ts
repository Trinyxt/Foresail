import { moved } from "./spaces";
import { go, kidsOf, setDraft, sortThreads, threadById, uid, useStore } from "./store";
import type { Folder, Head } from "./types";

export const ROW = 36;
/** A small heading, with some room above it. */
const LABEL = 40;
/** Chats a folder shows before the rest are behind "Show more". */
const FEW = 5;

export type Entry =
  /** `depth` is how many steps further in it sits, and `kids` the chats under it. */
  | { kind: "thread"; key: string; y: number; thread: Head; lane: number; folder?: string; depth: number; kids: Head[] }
  /** A closed folder has one wire for everything inside. `depth` is 1 when it sits inside a workspace. */
  | { kind: "folder"; key: string; y: number; folder: Folder; threads: Head[]; lane?: number; height: number; depth: number }
  | { kind: "empty"; key: string; y: number; folder: string; depth: number }
  /** `of` is the folder or chat that has more. */
  | { kind: "more"; key: string; y: number; of: string; folder?: string; depth: number; hidden: number }
  | { kind: "label"; key: "pinned" | "rest"; y: number };

export const isSpaceFolder = (f: Folder, projects = useStore.getState().projects) => projects.some((p) => p.id === f.projectId && p.folders);

/** The workspace a folder sits in. There's only one level, so a workspace is never in another. */
export const spaceAround = (f: Folder | undefined, { folders, projects } = useStore.getState()) => (f?.parentId && !isSpaceFolder(f, projects) ? folders.find((p) => p.id === f.parentId && isSpaceFolder(p, projects)) : undefined);

/** Folders made for a project only show while they have chats. A workspace always shows, since someone made it. */
export function visibleFolders(threads: Head[], folders: Folder[]) {
  const under = new Set([...kidsOf(threads).values()].flat().map((t) => t.id));
  const used = new Set(threads.filter((t) => !t.settled && !t.pinned && !under.has(t.id)).map((t) => t.folder));
  const { projects } = useStore.getState();
  return folders.filter((f) => !f.projectId || used.has(f.id) || isSpaceFolder(f, projects));
}

/** A new chat that goes in this folder. It's about the folder's project, or else the one its newest chat is about. */
export function newChatIn(folder: Folder) {
  const { projects, threads } = useStore.getState();
  const own = projects.find((p) => p.id === folder.projectId)?.id;
  const last = own ?? threads.filter((t) => t.folder === folder.id && !t.parentId).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.projectId;
  if (last !== undefined && (!last || projects.some((p) => p.id === last))) setDraft({ projectId: last });
  patchFolder(folder.id, { closed: false });
  go({ page: "home", ...(!own && { folder: folder.id }) });
  // Already there, it wouldn't take the keyboard by itself.
  document.querySelector<HTMLElement>("[data-composer] textarea")?.focus();
}

/** Where everything in the sidebar goes: pinned chats, then folders, then the rest. `opened` are the chats on screen, `full` the folders showing everything. */
export function layoutSidebar(threads: Head[], all: Folder[], opened: string[] = [], full: string[] = []) {
  const folders = visibleFolders(threads, all);
  const { open: every, settled } = sortThreads(threads);
  const kids = kidsOf(threads);
  const under = new Set([...kids.values()].flat().map((t) => t.id));
  const open = every.filter((t) => !under.has(t.id));
  const known = new Set(folders.map((f) => f.id));
  const entries: Entry[] = [];
  let y = 0;
  // One cable for each agent, which its chats branch off.
  const cables: string[] = [];
  const laneOf = (t: Head) => (cables.includes(t.agentId) ? cables.indexOf(t.agentId) : cables.push(t.agentId) - 1);
  const put = (thread: Head, depth: number, folder?: string) => {
    const mine = kids.get(thread.id) ?? [];
    entries.push({ kind: "thread", key: thread.id, y, thread, lane: laneOf(thread), folder, depth, kids: mine });
    y += ROW;
    return mine;
  };
  /** Anything that's on screen or wants attention is never hidden. */
  const few = (all: Head[], of: string, wants: (t: Head) => boolean = (t) => t.status !== "idle" || t.unread || opened.includes(t.id)) => (full.includes(of) ? all : all.filter((t, i) => i < FEW || wants(t)));
  const more = (all: Head[], shown: Head[], of: string, depth: number, folder?: string) => {
    if (all.length <= FEW || (shown.length === all.length && !full.includes(of))) return;
    entries.push({ kind: "more", key: `${of} more`, y, of, folder, depth, hidden: all.length - shown.length });
    y += ROW;
  };
  const add = (thread: Head, folder?: string, baseDepth = 1) => {
    const depth = folder ? baseDepth : 0;
    const mine = put(thread, depth, folder);
    if (thread.folded || !mine.length) return;
    const shown = few(mine, thread.id);
    shown.forEach((t) => put(t, depth + 1, folder));
    more(mine, shown, thread.id, depth + 1, folder);
  };
  const label = (key: "pinned" | "rest") => {
    entries.push({ kind: "label", key, y });
    y += LABEL;
  };
  const pinned = open.filter((t) => t.pinned);
  if (pinned.length) label("pinned");
  pinned.forEach((t) => add(t));
  if (pinned.length && folders.length) y += 12;
  const projects = useStore.getState().projects;
  const spaceIds = new Set(folders.filter((f) => isSpaceFolder(f, projects)).map((f) => f.id));
  const direct = (folderId: string) => open.filter((t) => !t.pinned && t.folder === folderId);
  const expand = (all: Head[]) => all.flatMap((t) => [t, ...(kids.get(t.id) ?? [])]);
  const addFolder = (folder: Folder, depth: number): Head[] => {
    const children = spaceIds.has(folder.id) ? folders.filter((f) => f.parentId === folder.id && !spaceIds.has(f.id)) : [];
    const inside = direct(folder.id);
    const childHeads = children.flatMap((c) => direct(c.id));
    const everyone = expand([...inside, ...childHeads]);
    const head: Entry = { kind: "folder", key: folder.id, y, folder, threads: everyone, height: ROW, depth };
    entries.push(head);
    y += ROW;
    if (folder.closed) {
      const first = inside[0] ?? childHeads[0];
      if (first) head.lane = laneOf(first);
    } else {
      for (const child of children) addFolder(child, depth + 1);
      const chatDepth = depth + 1;
      const shown = few(inside, folder.id, (t) => [t, ...(kids.get(t.id) ?? [])].some((k) => k.status !== "idle" || k.unread || opened.includes(k.id)));
      shown.forEach((t) => add(t, folder.id, chatDepth));
      more(inside, shown, folder.id, chatDepth, folder.id);
      if (!inside.length && !children.length) {
        entries.push({ kind: "empty", key: `${folder.id} empty`, y, folder: folder.id, depth: chatDepth });
        y += ROW;
      }
    }
    head.height = y - head.y;
    return everyone;
  };
  for (const folder of folders) {
    if (folder.parentId && spaceIds.has(folder.parentId) && !spaceIds.has(folder.id)) continue;
    addFolder(folder, 0);
  }
  const rest = open.filter((t) => !t.pinned && !(t.folder && known.has(t.folder)));
  // Also there with nothing under it, as the place to drop a chat that's leaving its folder.
  if (folders.length || rest.length) label("rest");
  rest.forEach((t) => add(t));
  return { entries, height: y, lanes: cables.length, settled };
}

const { getState: get, setState: set } = useStore;

export const patchFolder = (id: string, d: Partial<Folder>) => set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, ...d } : f)) }));

/** A workspace and its place in the sidebar are one thing, so they share a name. */
export function renameFolder({ id, projectId }: Folder, name: string) {
  patchFolder(id, { name });
  set((s) => ({ projects: s.projects.map((p) => (p.id === projectId && p.folders ? { ...p, name } : p)) }));
}

/** Makes a folder, with a chat in it if there's one, and lets its name be typed straight away. */
export function newFolder(threadId?: string) {
  const id = uid();
  set((s) => ({ folders: [{ id, name: "New folder" }, ...s.folders], renamingFolder: id, sidebar: true }));
  if (threadId) moveToFolder(threadId, id);
}

/** Chats in split view move together, and subchats go along with theirs. A subchat that's moved by itself becomes a chat like any other. */
export function moveToFolder(threadId: string, folder: string | undefined) {
  const group = threadById(threadId)?.group;
  set((s) => {
    const going = new Set(s.threads.filter((t) => t.id === threadId || (group && t.group === group && !t.parentId)).map((t) => t.id));
    return { threads: s.threads.map((t) => (going.has(t.id) ? { ...t, ...moved(t, folder), folder, pinned: false, parentId: undefined } : t.parentId && going.has(t.parentId) ? { ...t, ...moved(t, folder), folder } : t)) };
  });
}

/** Puts a chat under another one. Whatever is under it comes along, since there's only one level. */
export function moveUnder(threadId: string, to: string) {
  const parent = threadById(threadById(to)?.parentId ?? "") ?? threadById(to);
  if (!parent || parent.id === threadId) return;
  set((s) => ({ threads: s.threads.map((t) => (t.id === parent.id ? { ...t, folded: false } : t.id === threadId || t.parentId === threadId ? { ...t, ...moved(t, parent.folder), parentId: parent.id, folder: parent.folder, pinned: false, folded: undefined } : t)) }));
}

/** The chats inside go back to the list, and any folders inside move up to the top level. */
export function deleteFolder(id: string) {
  set((s) => ({
    folders: s.folders.filter((f) => f.id !== id).map((f) => (f.parentId === id ? { ...f, parentId: undefined } : f)),
    threads: s.threads.map((t) => (t.folder === id ? { ...t, folder: undefined } : t)),
  }));
}

/** Moves a folder into a workspace, or back out when `parentId` is undefined. Its chats join or leave the workspace with it, as when they're moved by themselves. */
export function moveFolderTo(id: string, parentId: string | undefined) {
  const { folders, projects } = get();
  const folder = folders.find((f) => f.id === id);
  if (!folder || isSpaceFolder(folder, projects) || spaceAround(folder)?.id === parentId) return;
  if (parentId) {
    const target = folders.find((f) => f.id === parentId);
    if (!target || !isSpaceFolder(target, projects)) return;
  }
  set((s) => ({
    // It's no longer only about its project, whose next chats get a folder of their own.
    folders: s.folders.map((f) => (f.id === id ? { ...f, parentId, ...(parentId && { projectId: undefined }) } : parentId && f.id === parentId ? { ...f, closed: false } : f)),
  }));
  set((s) => ({ threads: s.threads.map((t) => (t.folder === id ? { ...t, ...moved(t, id) } : t)) }));
}

/** Lets go of a folder on another one: into a workspace, or else beside it. */
export function dropFolder(id: string, on: string) {
  const { folders, projects } = get();
  const source = folders.find((f) => f.id === id);
  const target = folders.find((f) => f.id === on);
  if (!source || !target || id === on) return;
  const around = spaceAround(target);
  const beside = (f: Folder) => placeFolder(id, folders.findIndex((x) => x.id === f.id));
  if (isSpaceFolder(source, projects)) return around?.id !== id && beside(around ?? target);
  if (isSpaceFolder(target, projects)) return moveFolderTo(id, on);
  moveFolderTo(id, around?.id);
  beside(target);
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
    const nested = kind === "folder" && !!spaceAround(get().folders.find((f) => f.id === id));
    set({ drag: { kind, id, label, x: e.clientX, y: e.clientY, over: kind === "folder" && !over && !nested ? null : over } });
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
    const { drag } = get();
    end();
    if (!dragging) return;
    // Letting go also counts as a click on whatever is under the mouse.
    const swallow = (e: MouseEvent) => (e.stopPropagation(), e.preventDefault());
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, true));
    if (!drag || drag.over === null) return;
    if (kind === "thread") moveToFolder(id, drag.over || undefined);
    else if (!drag.over) moveFolderTo(id, undefined);
    else dropFolder(id, drag.over);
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
