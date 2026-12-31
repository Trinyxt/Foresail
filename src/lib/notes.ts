/** What agents found out about a project, kept for the next chat so it isn't worked out again. */
import { patchItem, patchThread, threadById, useStore } from "./store";
import { isSpace, partsOf } from "./spaces";
import type { Item, Project, Thread } from "./types";

/** Every new chat reads all of it, so it has to stay short. */
export const NOTES_ROOM = 3000;

const NOTE = /^[ \t>*-]*`?\[note:[ \t]*(.+?)\][`*. \t]*$/gim;
const linesOf = (notes = "") => notes.split("\n").map((l) => l.trim()).filter(Boolean);
const projectOf = (thread: Thread | undefined) => useStore.getState().projects.find((p) => p.id === thread?.projectId);
const setNotes = (id: string, notes: string) => useStore.setState((s) => ({ projects: s.projects.map((p): Project => (p.id === id ? { ...p, notes } : p)) }));

/** What goes around the first message an agent gets in a chat. Later ones don't need it: it's in the conversation by then. */
export function notesFor(thread: Thread, agentId: string | undefined) {
  const project = projectOf(thread);
  if (!project || !agentId || thread.sessions[agentId] || !useStore.getState().settings.notes) return { before: "", after: "" };
  const notes = linesOf(project.notes);
  // A workspace has notes of its own, and what's known about its projects helps here too.
  const about = isSpace(project) ? partsOf(thread).flatMap((p) => { const known = linesOf(p.project?.notes); return known.length ? [`Notes about ${p.name} from earlier chats. They can be out of date:\n${known.map((n) => `- ${n}`).join("\n")}\n\n---\n\n`] : []; }).join("") : "";
  return {
    before: about + (notes.length ? `Notes about this project from earlier chats. They can be out of date:\n${notes.map((n) => `- ${n}`).join("\n")}\n\n---\n\n` : ""),
    after: `\n\n(If you find out something about this project that would save a later chat real time, and it isn't in ${notes.length ? "the notes above or " : ""}the project's own documentation, end your reply with it on a line of its own, like this: [note: the tests need "npm run build" first]. Only lasting facts you've seen to be true, each in one short sentence, two at most, never keys or personal details. Usually there's nothing to add.)`,
  };
}

/** Takes the notes out of a turn's replies and keeps them with the project. */
export function keepNotes(threadId: string, turn: Item[]) {
  const project = projectOf(threadById(threadId));
  if (!project || !useStore.getState().settings.notes) return;
  let kept = linesOf(project.notes);
  const found = new Map<string, { text: string; noted: string[] }>();
  for (const i of turn) {
    if (i.kind !== "text") continue;
    const notes = [...i.text.matchAll(NOTE)].map((m) => m[1].trim().slice(0, 300));
    if (!notes.length) continue;
    const noted = notes.filter((n, at) => notes.indexOf(n) === at && !kept.some((k) => k.toLowerCase() === n.toLowerCase()) && [...kept, n].join("\n").length <= NOTES_ROOM).slice(0, 2);
    kept = [...kept, ...noted];
    found.set(i.id, { text: i.text.replace(NOTE, "").trimEnd(), noted });
  }
  if (!found.size) return;
  patchThread(threadId, (t) => ({ items: t.items.map((i) => (i.kind === "text" && found.has(i.id) ? { ...i, ...found.get(i.id), ...(!found.get(i.id)!.noted.length && { noted: undefined }) } : i)) }));
  setNotes(project.id, kept.join("\n"));
}

export function removeNote(threadId: string, itemId: string, note: string) {
  const project = projectOf(threadById(threadId));
  if (project) setNotes(project.id, linesOf(project.notes).filter((n) => n !== note).join("\n"));
  patchItem(threadId, (i) => i.id === itemId, (i) => ({ ...i, noted: i.kind === "text" ? i.noted?.filter((n) => n !== note) : undefined }) as Item);
}

/** Clears saved notes for one project, or across every project when `projectId` is omitted. */
export function clearMemory(projectId?: string) {
  useStore.setState((s) => ({
    projects: s.projects.map((p) => (!projectId || p.id === projectId ? (p.notes ? { ...p, notes: "" } : p) : p)),
    threads: s.threads.map((t) =>
      !projectId || t.projectId === projectId
        ? { ...t, items: t.items.some((i) => i.kind === "text" && i.noted?.length) ? t.items.map((i) => (i.kind === "text" && i.noted ? { ...i, noted: undefined } : i)) : t.items }
        : t,
    ),
  }));
}
