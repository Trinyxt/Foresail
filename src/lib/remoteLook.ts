/** What a phone can ask to see. Nothing here changes anything. */
import { AUTO, pickedOf } from "./auto";
import { allowedEffort, effortsOf, modelsOf } from "./catalog";
import { commandsFor } from "./commands";
import { imageUrl } from "./files";
import { doing, helpersIn, type Placed } from "./helpers";
import { cut, tail } from "./remoteSlim";
import { canContinue } from "./runner";
import { searchMessages } from "./search";
import { changesOf } from "./spaces";
import { sortThreads, threadById, useStore } from "./store";
import type { Agent, Attachment, Catalog, Head, Item, Project, Thread } from "./types";
import { totalOf } from "./usage";
import type { About, Changes, ChatRow, Found, FromPhone, HelperRow, HelperView, ModelRow, More, Slash } from "./wire";

/** The models to pick from, always with the usual one. */
export function offered(agent: Agent, catalogs: Record<string, Catalog>, usual = ""): ModelRow[] {
  const all = modelsOf(agent, catalogs).slice(0, 600).map(({ id, name, group, older, efforts }) => ({ id, name, group, older, ...(efforts?.length && { efforts }) }));
  return all.some((m) => m.id === usual) ? all : [{ id: usual, name: usual === AUTO ? "Automatic" : usual || "Default" }, ...all];
}

export const rowOf = (t: Head, projects: Project[]): ChatRow => ({
  id: t.id, title: cut(t.title, 120), agentId: t.agentId, project: projects.find((p) => p.id === t.projectId)?.name ?? "", status: t.status, unread: t.unread, pinned: t.pinned, updatedAt: t.updatedAt, startedAt: t.startedAt,
  ...(t.folder && { folder: t.folder }), ...(t.parentId && { parentId: t.parentId }), ...(t.limited && { until: t.limited.until }), ...(t.capped && { capped: true }), ...(t.settled && { settled: true }),
});

const helperRow = ({ helper: h, parent }: Placed): HelperRow => ({
  id: h.id, task: cut(h.task, 200), type: h.type, state: h.state, startedAt: h.startedAt, seconds: h.seconds, stoppable: !!h.taskId, doing: cut(doing(h), 300), ...(parent && { parent: cut(parent.task || "another subagent", 120) }),
});
/** Each change makes a new object, so one number for each tells whether it's still the same. */
const versions = new WeakMap<object, number>();
let version = Date.now();
const versionOf = (h: object) => versions.get(h) ?? (versions.set(h, ++version), version);

export function about(t: Thread): About {
  const helpers = helpersIn(t.items);
  const { agents, catalogs, projects } = useStore.getState();
  const agent = agents.find((a) => a.id === t.agentId);
  const model = pickedOf(t);
  const busy = t.status === "working" || t.status === "waiting";
  return {
    title: cut(t.title, 200), agentId: t.agentId, model, mode: t.mode, plan: t.plan, team: !!t.team, status: t.status, pinned: !!t.pinned, settled: t.settled,
    effort: allowedEffort(t.effort, agent, model, catalogs) ?? "",
    efforts: effortsOf(agent, model, catalogs),
    project: projects.find((p) => p.id === t.projectId)?.name ?? "",
    branch: t.branch,
    filled: t.filled?.[t.agentId],
    used: Object.values(t.used ?? {}).reduce((sum, u) => sum + totalOf(u), 0),
    ...(t.pr && { pr: { number: t.pr.number, url: t.pr.url, state: t.pr.state } }),
    held: busy ? undefined : t.limited ? "limit" : t.capped ? "cap" : canContinue(t) ? "stopped" : t.queue.length ? "queue" : undefined,
    until: t.limited?.until,
    helpers: { all: helpers.length, working: helpers.filter((p) => p.helper.state === "running").length },
  };
}

/** Only on the PC: they show something there, or run something in its terminal. */
const PC_ONLY = new Set(["model", "effort", "clear", "terminal", "window", "changes", "subagents", "diff", "branch", "fork", "export", "theme", "memory", "key", "login", "resume"]);
export const commandsOf = (t: Thread) => commandsFor(useStore.getState().agents.find((a) => a.id === t.agentId), t.cwd, t).filter((c) => !PC_ONLY.has(c.name));

export function chatOf(id: string) {
  const thread = threadById(id);
  if (!thread) throw new Error("This chat has been deleted.");
  return thread;
}

/** An item of a chat, or a step of one of its subagents. */
export function itemIn(items: Item[], id: string): Item | undefined {
  for (const i of items) {
    if (i.id === id) return i;
    const inside = i.kind === "helper" ? itemIn(i.steps, id) : undefined;
    if (inside) return inside;
  }
}

const PICTURE = 700_000;
/** Small enough to pass through. */
async function pictureOf(file: Attachment | undefined) {
  if (!file?.image) throw new Error("That picture isn't there any more.");
  const url = await imageUrl(file);
  if (url.length <= PICTURE) return url;
  const picture = await createImageBitmap(await (await fetch(url)).blob());
  for (const side of [1800, 1200, 700]) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const small = canvas.toDataURL("image/jpeg", 0.82);
    if (small.length <= PICTURE) return small;
  }
  throw new Error("That picture is too big to send.");
}

const lines = (patch: string, sign: string) => patch.split("\n").filter((l) => l[0] === sign && !l.startsWith(sign.repeat(3))).length;
async function changes(thread: Thread): Promise<Changes> {
  const all = await changesOf(thread);
  let left = 450_000;
  const files = all.flatMap(({ part, changes }) => changes.map((c) => {
    const patch = c.patch.slice(0, Math.min(left, 80_000));
    left -= patch.length;
    return { ...(all.length > 1 && { folder: part.name }), path: c.path, added: c.added, plus: lines(c.patch, "+"), minus: lines(c.patch, "-"), patch, ...(patch.length < c.patch.length && { cut: true }) };
  }));
  return { files, problems: all.flatMap(({ part, error }) => (!error ? [] : [`${all.length > 1 ? `${part.name}: ` : ""}${/not a git repository/i.test(error) ? "This folder isn't a git repository, so there's nothing to compare against." : error}`])) };
}

type Asked = Extract<FromPhone, { n: string }>;
export const READS = new Set<string>(["more", "picture", "changes", "commands", "find", "archived", "helpers", "helper"]);

export async function read(m: Asked): Promise<unknown> {
  const { threads, projects } = useStore.getState();
  switch (m.t) {
    case "archived": return sortThreads(threads).settled.slice(0, 200).map((t) => rowOf(t, projects));
    case "find": {
      const words = String(m.text).trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return { chats: [], hits: [] } satisfies Found;
      const { open, settled } = sortThreads(threads);
      const all = [...open, ...settled];
      return {
        chats: all.filter((t) => words.every((w) => t.title.toLowerCase().includes(w))).slice(0, 30).map((t) => rowOf(t, projects)),
        hits: searchMessages(all, m.text).map((h) => ({ id: h.threadId, title: cut(threadById(h.threadId)?.title ?? "", 120), mine: h.mine, text: h.text })),
      } satisfies Found;
    }
    case "helpers": return helpersIn(chatOf(m.id).items).map(helperRow);
    case "helper": {
      const one = helpersIn(chatOf(m.id).items).find((p) => p.helper.id === m.item);
      if (!one) throw new Error("That subagent isn't there any more.");
      const now = versionOf(one.helper);
      if (m.have === now) return { version: now } satisfies HelperView;
      const { shown, earlier } = tail(one.helper.steps, Math.min(Math.max(m.count, 1), 2000));
      return { version: now, row: helperRow(one), prompt: one.helper.prompt !== one.helper.task ? cut(one.helper.prompt ?? "", 20_000) : "", steps: shown, earlier, reply: cut(one.helper.reply ?? "", 20_000) } satisfies HelperView;
    }
    case "changes": return changes(chatOf(m.id));
    case "commands": return commandsOf(chatOf(m.id)).slice(0, 200).map(({ name, hint, args }): Slash => ({ name, hint: cut(hint ?? "", 160), args }));
    case "more": {
      const item = itemIn(chatOf(m.id).items, m.item);
      if (item?.kind !== "tool") throw new Error("That isn't there any more.");
      return { detail: cut(item.detail, 100_000), output: cut(item.output ?? "", 200_000) } satisfies More;
    }
    case "picture": {
      const item = itemIn(chatOf(m.id).items, m.item);
      return pictureOf(item?.kind === "tool" ? item.picture : item?.kind === "user" ? item.files?.[m.at] : undefined);
    }
    default: throw new Error("Foresail on the PC doesn't know how to do that.");
  }
}
