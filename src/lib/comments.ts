/** What you say about the lines an agent changed, until it's sent. */
import { uid, useStore } from "./store";

export interface Line {
  /** "+", "-" or " ". */
  sign: string;
  text: string;
  /** Where it is in the file now. A removed line has the number it had before. */
  number: number;
}
export interface Comment extends Line {
  id: string;
  path: string;
  words: string;
  editing: boolean;
}

/** A diff's lines with their numbers. `null` is a gap between two parts. */
export function linesOf(patch: string): (Line | null)[] {
  const at = patch.search(/^@@/m);
  if (at < 0) return [];
  let was = 0;
  let now = 0;
  return patch.slice(at).replace(/\n$/, "").split("\n").flatMap((l): (Line | null)[] => {
    const start = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
    if (start) {
      [was, now] = [+start[1], +start[2]];
      return [null];
    }
    // Says that the file doesn't end with an empty line.
    if (l[0] === "\\") return [];
    const sign = l[0] === "+" || l[0] === "-" ? l[0] : " ";
    const line = { sign, text: l.slice(1), number: sign === "-" ? was : now };
    if (sign !== "+") was++;
    if (sign !== "-") now++;
    return [line];
  });
}

/** Which line a comment belongs to by now, since lines move as the agent works. -1 when it's gone. */
export function placeOf(comment: Line, lines: (Line | null)[]) {
  let best = -1;
  lines.forEach((l, i) => {
    if (!l || l.sign !== comment.sign || l.text !== comment.text) return;
    if (best < 0 || Math.abs(l.number - comment.number) < Math.abs(lines[best]!.number - comment.number)) best = i;
  });
  return best;
}

const NONE: Comment[] = [];
export const commentsOf = (threadId: string) => useStore.getState().comments[threadId] ?? NONE;
export const useComments = (threadId: string) => useStore((s) => s.comments[threadId] ?? NONE);
const change = (threadId: string, fn: (all: Comment[]) => Comment[]) => useStore.setState((s) => ({ comments: { ...s.comments, [threadId]: fn(s.comments[threadId] ?? []) } }));

export const addComment = (threadId: string, path: string, line: Line) => change(threadId, (all) => [...all, { ...line, id: uid(), path, words: "", editing: true }]);
export const patchComment = (threadId: string, id: string, patch: Partial<Comment>) => change(threadId, (all) => all.map((c) => (c.id === id ? { ...c, ...patch } : c)));
export const removeComments = (threadId: string, ids: string[]) => change(threadId, (all) => all.filter((c) => !ids.includes(c.id)));

/** All of them as one message, each with the line it's about. */
export function commentsMessage(comments: Comment[]) {
  const each = comments.map((c) => `${c.path}, ${c.sign === "-" ? "a line you removed" : `line ${c.number}`}:\n> ${c.text.trim().slice(0, 300) || "(an empty line)"}\n${c.words.trim()}`);
  return `${comments.length === 1 ? "A comment" : "Comments"} on the changes:\n\n${each.join("\n\n")}`;
}
