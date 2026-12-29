/** Workspaces: project folders that belong together, such as an app and its website, so one chat can work in all of them. */
import { removeKey } from "./keys";
import { native, type Change } from "./native";
import { insideOf, placeOf } from "./places";
import { folderFor, patchThread, setDraft, uid, useStore } from "./store";
import type { Agent, Head, Project, Thread } from "./types";

type Where = Pick<Thread, "projectId" | "cwd" | "parts" | "branch">;

/** One folder a chat works in. `path` is the project's own, or a copy of it. */
export interface Part { path: string; name: string; project?: Project; branch?: string }

export const isSpace = (p: Project | undefined) => !!p?.folders;

/** The projects in a workspace, the one agents start in first. Any other project is just itself. */
export const membersOf = (p: Project | undefined, projects = useStore.getState().projects): Project[] => (!p ? [] : p.folders ? p.folders.flatMap((id) => projects.find((x) => x.id === id && !x.folders) ?? []) : [p]);

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Every folder a chat works in, the one its agent starts in first. */
export function partsOf(thread: Where, projects = useStore.getState().projects): Part[] {
  if (thread.parts) return thread.parts.map(({ projectId, path, branch }) => { const project = projects.find((p) => p.id === projectId); return { path, branch, project, name: project?.name ?? nameOf(path) }; });
  const own = projects.find((p) => p.id === thread.projectId);
  if (!isSpace(own)) return [{ path: thread.cwd, branch: thread.branch, project: own, name: own?.name ?? nameOf(thread.cwd) }];
  // A chat stays where it started, since agents only find what they remember from there.
  const main = projects.find((p) => !p.folders && p.path === thread.cwd);
  return [{ path: thread.cwd, branch: thread.branch, project: main, name: main?.name ?? nameOf(thread.cwd) }, ...membersOf(own, projects).filter((p) => p.path !== thread.cwd).map((p) => ({ path: p.path, project: p, name: p.name }))];
}

export const othersOf = (thread: Where) => partsOf(thread).slice(1);

const plain = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
/** Whether a folder or file is in another folder, or is that folder. */
export const within = (path: string, folder: string) => `${plain(path)}/`.startsWith(`${plain(folder)}/`);

/** A file as agents should be told of it: from the chat's own folder, or in full when it's in another one. */
export const fileIn = (cwd: string, root: string, path: string) => (within(insideOf(cwd), root) ? path : `${root.replaceAll("\\", "/").replace(/\/$/, "")}/${path}`);

/** What agents have to know about the folders. Nothing when there's only one. */
export function foldersNote(thread: Where) {
  const [first, ...others] = partsOf(thread);
  if (!others.length) return "";
  return `This chat works in ${others.length + 1} project folders that belong together, and you can read and change all of them:
- ${first.name}: ${insideOf(first.path)} (you start here)
${others.map((p) => `- ${p.name}: ${insideOf(p.path)}`).join("\n")}
Use full paths for the ones you don't start in, and run each project's commands in its own folder. Before you change something in one of those, read its AGENTS.md or CLAUDE.md if it has one. When a change in one project needs a matching change in another, make both.`;
}

/** For agents that remember: with their first message, and again when the folders have changed. */
export function foldersNews(thread: Thread, agent: Agent, remembers: boolean) {
  const now = othersOf(thread).map((p) => p.path).join("\n");
  if (now === (remembers ? (thread.toldFolders?.[agent.id] ?? "") : "")) return "";
  patchThread(thread.id, (t) => ({ toldFolders: { ...t.toldFolders, [agent.id]: now } }));
  return now ? `${remembers ? "The folders have changed. " : ""}${foldersNote(thread)}` : `This chat only works in ${insideOf(thread.cwd)} now. Leave the other project folders alone.`;
}

export interface Changed { part: Part; /** Where the paths start, which can be further up than the folder. */ root: string; changes: Change[]; error?: string }

/** The same answer for two folders means they're in one repository, so it's only kept once. */
const once = <T extends { changes: Change[] }>(all: T[]) => all.filter((a, i) => !a.changes.length || !all.slice(0, i).some((b) => JSON.stringify(b.changes) === JSON.stringify(a.changes)));

/** What hasn't been committed, by folder. */
export const changesOf = async (thread: Where): Promise<Changed[]> =>
  once(await Promise.all(partsOf(thread).map(async (part, i) => {
    const root = (i && (await native.repo(part.path).catch(() => null))?.root) || insideOf(part.path);
    return native.changes(part.path).then((changes) => ({ part, root, changes }), (e) => ({ part, root, changes: [], error: String(e) }));
  })));

/** What a chat did in its copies, by folder. Folders it shares with the project aren't copies. */
export const copiesOf = (thread: Where) => partsOf(thread).filter((p): p is Part & { project: Project } => !!p.project && p.project.path !== p.path && !!p.branch?.startsWith("foresail/"));
export const copyChanges = async (thread: Where) => once(await Promise.all(copiesOf(thread).map(async (part) => ({ part, changes: await native.versionChanges(part.path, part.project.path) }))));

/** Where a new chat works: in the project's own folders, or in copies of those that git keeps track of. */
export async function settle(project: Project, name: string, separate: boolean): Promise<Pick<Thread, "cwd" | "branch" | "parts" | "unready">> {
  const members = membersOf(project);
  if (!members.length) throw new Error(`The folders in ${project.name} are gone. Choose others for it first.`);
  const repos = await Promise.all(members.map((m) => native.repo(m.path)));
  if (!separate || !repos.some((r) => r?.has_commits)) return { cwd: members[0].path, branch: repos[0]?.branch };
  const made: { root: string; inside: string; path: string; branch: string }[] = [];
  const parts: NonNullable<Thread["parts"]> = [];
  for (const [i, m] of members.entries()) {
    const repo = repos[i];
    const steps = (inside = "") => inside.split("/").filter(Boolean);
    // Two folders of one repository go in one copy, or they'd drift apart.
    const same = repo?.root ? made.find((x) => x.root === repo.root) : undefined;
    if (!repo?.has_commits) parts.push({ projectId: m.id, path: m.path, branch: repo?.branch });
    else if (same) {
      const top = steps(same.inside).reduce((p) => p.replace(/[\\/][^\\/]+$/, ""), same.path);
      parts.push({ projectId: m.id, path: [top, ...steps(repo.inside)].join(top.includes("\\") ? "\\" : "/"), branch: same.branch });
    } else {
      // Two projects can have folders with the same name.
      const copy = await native.worktree(m.path, i ? `${name}-${i + 1}` : name);
      made.push({ ...copy, root: repo.root ?? "", inside: repo.inside ?? "" });
      parts.push({ projectId: m.id, ...copy });
    }
  }
  const unready = members.some((m, i) => parts[i].path !== m.path && (m.setup?.trim() || m.copies?.length));
  return { cwd: parts[0].path, branch: parts[0].branch, ...(isSpace(project) && { parts }), ...(unready && { unready: true }) };
}

/** What changes about where a chat works when it's moved to a sidebar folder. In a workspace's it gets the other folders too, and out of
 * there it's back to its own. It always stays in the folder it started in, or its agents wouldn't remember anything. */
export function moved(thread: Head, folder: string | undefined): Partial<Thread> {
  const { projects, folders } = useStore.getState();
  const into = folders.find((f) => f.id === folder);
  // A folder inside a workspace is part of it.
  const goal = [folders.find((f) => f.id === into?.parentId), into].find((f) => f && projects.some((p) => p.id === f.projectId && p.folders))?.projectId;
  const space = projects.find((p) => p.id === goal && p.folders);
  if (space?.id === thread.projectId) return {};
  const now = partsOf(thread, projects);
  const copies = copiesOf(thread);
  const host = placeOf(thread.cwd)?.host;
  if (space && placeOf(space.path)?.host === host) {
    if (!copies.length) return { projectId: space.id, parts: undefined };
    // Its copies are part of it, so they stay instead of the project's own folders.
    const kept = [now[0], ...copies.filter((c) => c.path !== now[0].path)];
    const more = membersOf(space, projects).filter((m) => !kept.some((k) => k.project?.id === m.id));
    return { projectId: space.id, parts: [...kept.map((k) => ({ projectId: k.project?.id ?? "", path: k.path, branch: k.branch })), ...more.map((m) => ({ projectId: m.id, path: m.path }))] };
  }
  if (!isSpace(projects.find((p) => p.id === thread.projectId))) return {};
  return { projectId: now[0].project?.id ?? "", ...(!copies.some((c) => c.path !== now[0].path) && { parts: undefined }) };
}

/** Makes a workspace, or changes one. The first folder is where agents start. */
export function saveSpace(id: string | undefined, name: string, folders: string[]) {
  const { projects } = useStore.getState();
  const path = projects.find((p) => p.id === folders[0])!.path;
  const old = projects.find((p) => p.id === id);
  const space: Project = { ...old, id: old?.id ?? uid(), name, path, folders };
  useStore.setState((s) => ({
    projects: old ? s.projects.map((p) => (p.id === old.id ? space : p)) : [space, ...s.projects],
    ...(old && { folders: s.folders.map((f) => (f.projectId === old.id ? { ...f, name } : f)) }),
  }));
  if (!old) folderFor(space.id);
  return space;
}

/** Its folders and chats stay. The chats carry on in the one folder they started in. */
export async function removeSpace(id: string) {
  const { projects, draft } = useStore.getState();
  const space = projects.find((p) => p.id === id);
  if (!space?.folders) return;
  for (const key of space.keys ?? []) await removeKey(id, key).catch((e) => console.error("Couldn't remove a key", e));
  useStore.setState((s) => ({
    folders: s.folders.map((f) => (f.parentId && s.folders.some((p) => p.id === f.parentId && p.projectId === id) ? { ...f, parentId: undefined } : f)),
    threads: s.threads.map((t) => (t.projectId === id ? { ...t, projectId: partsOf(t, projects)[0].project?.id ?? space.folders![0] } : t)),
    projects: s.projects.filter((p) => p.id !== id),
  }));
  if (draft.projectId === id) setDraft({ projectId: space.folders[0] });
}
