/** What agents remember, made readable. */
import { native } from "./native";
import { isRemote } from "./places";
import { membersOf } from "./spaces";
import type { Project } from "./types";

/** One file, as the app finds it. */
export interface Kept {
  /** "claude" and "codex" wrote it themselves. "told" is what someone wrote for them. */
  kind: "claude" | "codex" | "told";
  by: string;
  everywhere: boolean;
  path: string;
  text: string;
  at: number;
}
export interface Memory extends Kept {
  title: string;
  about: string;
  body: string;
  /** It's read at the start of every chat. The rest is looked up when it's needed. */
  always: boolean;
}

const plain = (s: string) => s.trim().replace(/^(["'])([^]*)\1$/, "$2");

/** The name and description at the top of a file are for finding it, so they're taken out of the text. */
export function readMemory(k: Kept): Memory {
  const [whole = "", head = ""] = /^---\r?\n([^]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(k.text) ?? [];
  const at = (key: string) => plain(new RegExp(`^${key}:[ \\t]*(.+)$`, "m").exec(head)?.[1] ?? "");
  const file = k.path.split(/[\\/]/).pop() ?? k.path;
  const index = k.kind !== "told" && /^(MEMORY|memory_summary)\.md$/i.test(file);
  const words = (at("name") || file.replace(/\.md$/i, "")).replace(/[-_]+/g, " ").trim();
  const body = k.text.slice(whole.length).trim();
  return {
    ...k,
    body,
    title: k.kind === "told" ? file : /^MEMORY\.md$/i.test(file) ? "List of memories" : words.charAt(0).toUpperCase() + words.slice(1),
    about: at("description") || (index ? "" : (body.split("\n").map((l) => l.replace(/^[\s#>*-]+/, "").trim()).find(Boolean) ?? "").slice(0, 200)),
    always: k.kind === "told" || index,
  };
}

/** All of it for a project, or for each one in a workspace. */
export async function memoryOf(project: Project | undefined): Promise<Memory[]> {
  const folders = membersOf(project).map((p) => p.path).filter((p) => !isRemote(p));
  const all = (await Promise.all((folders.length ? folders : [null]).map((f) => native.memory(f)))).flat().map(readMemory);
  return all.filter((m, i) => all.findIndex((x) => x.path.toLowerCase() === m.path.toLowerCase()) === i);
}

export const findMemory = (all: Memory[], query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((m) => words.every((w) => `${m.title} ${m.about} ${m.body}`.toLowerCase().includes(w)));
};
/** Close enough to see what's big. */
export const tokensIn = (text: string) => Math.ceil(text.length / 4);
