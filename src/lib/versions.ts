import { native } from "./native";
import { isRemote } from "./places";
import { stop } from "./runner";
import { addItem, go, panesOf, patchThread, threadById, uid, useStore } from "./store";
import type { Head, Project } from "./types";
import { look } from "./undo";

/** Works in a copy of the project that the app made for it. */
export const hasCopy = (thread: Head | undefined, projects: Project[]) => !!thread && !isRemote(thread.cwd) && !!thread.branch?.startsWith("foresail/") && projects.some((p) => p.id === thread.projectId && p.path !== thread.cwd);

/** The chats next to this one whose work can be compared with it, itself included. */
export const versionsOf = <T extends Head>(id: string, threads: T[], projects: Project[]) => {
  const { projectId } = threads.find((t) => t.id === id) ?? {};
  return panesOf(id, threads).filter((t) => t.projectId === projectId && hasCopy(t, projects));
};

export const busy = (t: Head) => t.status === "working" || t.status === "waiting";

/** Brings what a chat did in its own copy into the project itself. All of it, or nothing. */
export async function keepVersion(threadId: string, archive: string[], /** Where to, when that isn't the project itself. Then what's on screen stays, too. */ into?: string) {
  const thread = threadById(threadId)!;
  const project = useStore.getState().projects.find((p) => p.id === thread.projectId)!;
  if (busy(thread)) throw new Error("It's still working. Wait for it to finish, or stop it first.");
  const to = into ?? project.path;
  const before = await look(to);
  const { files, already, conflicts } = await native.keepVersion(thread.cwd, to);
  if (already) throw new Error(`${project.name} already has these changes.`);
  if (conflicts.length) throw new Error(`Nothing was changed, because ${project.name} has different edits in the same places: ${conflicts.join(", ")}. Commit yours, ask this chat's agent to merge your branch into its copy, then try again.`);
  const after = await look(to);
  addItem(threadId, { id: uid(), kind: "kept", project: project.name, files, saves: before && after ? [{ root: before.root, before: before.id, after: after.id }] : [] });
  for (const id of archive) {
    stop(id);
    patchThread(id, () => ({ settled: true, unread: false }));
  }
  if (into === undefined) go({ page: "thread", id: threadId });
  return files;
}
