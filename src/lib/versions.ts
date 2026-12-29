import { native, type Change } from "./native";
import { isRemote } from "./places";
import { stop } from "./runner";
import { copiesOf, copyChanges, fileIn, partsOf } from "./spaces";
import { addItem, go, panesOf, patchThread, threadById, uid, useStore } from "./store";
import type { Head, Item, Project, Thread } from "./types";
import { look } from "./undo";

/** Works in a copy of the project that the app made for it. */
export const hasCopy = (thread: Head | undefined, projects: Project[]) => !!thread && !isRemote(thread.cwd) && (thread.parts ? copiesOf(thread).length > 0 : !!thread.branch?.startsWith("foresail/") && projects.some((p) => p.id === thread.projectId && !p.folders && p.path !== thread.cwd));

/** The chats next to this one whose work can be compared with it, itself included. */
export const versionsOf = <T extends Head>(id: string, threads: T[], projects: Project[]) => {
  const { projectId } = threads.find((t) => t.id === id) ?? {};
  return panesOf(id, threads).filter((t) => t.projectId === projectId && hasCopy(t, projects));
};

/** Everything that's different in a chat's copies. With several, each file says which project it's in. */
export async function versionOf(thread: Head): Promise<Change[]> {
  const all = await copyChanges(thread);
  return all.flatMap(({ part, changes }) => (partsOf(thread).length > 1 ? changes.map((c) => ({ ...c, path: `${part.name}/${c.path}` })) : changes));
}

export const busy = (t: Head) => t.status === "working" || t.status === "waiting";

/** Brings what a chat did in its own copy into the project itself. All of it, or nothing. */
export async function keepVersion(threadId: string, archive: string[], /** The chat whose folders it goes to, when that isn't the project itself. Then what's on screen stays, too. */ into?: Thread) {
  const thread = threadById(threadId)!;
  const project = useStore.getState().projects.find((p) => p.id === thread.projectId)!;
  if (busy(thread)) throw new Error("It's still working. Wait for it to finish, or stop it first.");
  const theirs = into && partsOf(into);
  const copies = copiesOf(thread).map((p) => ({ name: p.name, from: p.path, to: theirs?.find((t) => t.project?.id === p.project.id)?.path ?? p.project.path }));
  const changed = copies.length > 1 ? new Set((await copyChanges(thread)).flatMap((c) => (c.changes.length ? [c.part.path] : []))) : undefined;
  let left = changed ? copies.filter((c) => changed.has(c.from)) : copies;
  if (!left.length) throw new Error("This version didn't change anything.");
  const clash = (name: string, conflicts: string[]) => new Error(`Nothing was changed, because ${name} has different edits in the same places: ${conflicts.join(", ")}. Commit yours, ask this chat's agent to merge your branch into its copy, then try again.`);
  // All of it or nothing, so every folder is tried before the first is changed.
  if (left.length > 1) {
    const fits = await Promise.all(left.map(async (c) => ({ c, ...(await native.keepVersion(c.from, c.to, true)) })));
    const bad = fits.filter((f) => f.conflicts.length);
    if (bad.length) throw clash(bad.map((f) => f.c.name).join(" and "), bad.flatMap((f) => f.conflicts.map((x) => `${f.c.name}/${x}`)));
    left = fits.filter((f) => !f.already).map((f) => f.c);
  }
  const home = theirs?.[0].path ?? partsOf(thread)[0].project?.path ?? project.path;
  const files: string[] = [];
  const saves: Extract<Item, { kind: "kept" }>["saves"] = [];
  const kept = () => files.length && addItem(threadId, { id: uid(), kind: "kept", project: project.name, files, saves });
  let already = !left.length;
  for (const { name, from, to } of left) {
    const before = (await look([to]))?.[0];
    try {
      const done = await native.keepVersion(from, to);
      if (done.conflicts.length) throw files.length ? new Error(`${name} was edited in the same places just now, so its part wasn't brought in: ${done.conflicts.join(", ")}. The rest was.`) : clash(name, done.conflicts);
      already ||= done.already && left.length === 1;
      files.push(...(copies.length > 1 && before ? done.files.map((f) => fileIn(home, before.root, f)) : done.files));
    } catch (e) {
      // What did go in can still be undone.
      kept();
      throw e;
    }
    const after = (await look([to]))?.[0];
    if (before && after) saves.push({ root: before.root, before: before.before, after: after.before });
  }
  if (already) throw new Error(`${project.name} already has these changes.`);
  kept();
  for (const id of archive) {
    stop(id);
    patchThread(id, () => ({ settled: true, unread: false }));
  }
  if (into === undefined) go({ page: "thread", id: threadId });
  return files;
}
