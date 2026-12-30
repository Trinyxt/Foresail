import { native } from "./native";
import { isRemote } from "./places";

/** Folders and files an agent or you wrote down, so a click can show them in File Explorer. */

const START = String.raw`(?<![\w/\\])(?:[a-z]:|~|%\w+%)[\\/]`;
/** From where a path starts to where it can't go on. Folders can have spaces, so it often takes in some words after it. */
const WRITTEN = new RegExp(`${START}(?:(?!${START})[^<>"|?*\\n])*`, "gi");
const WHOLE = new RegExp(`^${START}[^<>"|?*\\n]*$`, "i");

/** The text cut up into what may start with a path, and what doesn't. */
export function cutPaths(text: string) {
  const parts: { text: string; path: boolean }[] = [];
  let at = 0;
  for (const m of text.matchAll(WRITTEN)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), path: false });
    parts.push({ text: m[0], path: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), path: false });
  return parts;
}

/** Every place the path could end, the longest first. */
export function endings(text: string) {
  const ends = new Set<string>();
  const words = text.slice(0, 260).split(/(?<=\S)(?=\s)/).slice(0, 12);
  for (let n = words.length; n; n--) {
    const all = words.slice(0, n).join("").trimEnd();
    for (const end of [all, all.replace(/[.,;:!?)\]}'’*]+$/, ""), all.replace(/[)\]},;'’].*$/, ""), all.replace(/:\d+(?:[:-]\d+)*[.,;:!?)\]}'’*]*$/, "")]) if (end) ends.add(end);
  }
  return [...ends].sort((a, b) => b.length - a.length);
}

/** Where a path that stands on its own leads, or null when it doesn't look like one here. */
export function whereTo(written: string, cwd: string) {
  let path = written.trim();
  if (isRemote(cwd) || !path || path.length > 260) return null;
  try {
    if (/^file:/i.test(path) || /%[\da-f]{2}/i.test(path)) path = decodeURI(path);
  } catch {
    // It has a % of its own.
  }
  path = path.replace(/^file:\/{2,3}(?=[a-z]:)/i, "").replace(/^\/(?=[a-z]:)/i, "").replace(/#L\d+.*$/i, "").replace(/(?<=.{2}):\d+(?:[:-]\d+)*$/, "");
  if (WHOLE.test(path)) return path;
  // One in the chat's folder. It needs a slash or an ending, or every other word would be looked up.
  if (!/^[a-z]:[\\/]/i.test(cwd) || /^[\\/\-@#]|[<>"|?*:\n]|\s/.test(path) || !/[\\/]|\.\w{1,10}$/.test(path)) return null;
  return `${cwd.replace(/[\\/]$/, "")}/${path}`;
}

/** What's there: a folder, a file, or nothing. */
export type There = "folder" | "file" | null;
const known = new Map<string, { there: There; at: number }>();
let asking: Map<string, Promise<There>> | null = null;

/** What was found there before. Something missing is looked for again after a while, as the agent may have made it since. */
export function knownPath(path: string) {
  const had = known.get(path);
  return had && (had.there || Date.now() - had.at < 10_000) ? had.there : undefined;
}

/** Looks a path up. Everything asked for at once goes in one go. */
export function lookUp(path: string): Promise<There> {
  const had = knownPath(path);
  if (had !== undefined) return Promise.resolve(had);
  if (!asking) {
    const batch = (asking = new Map<string, Promise<There>>());
    all = new Promise((done) =>
      setTimeout(async () => {
        asking = null;
        const paths = [...batch.keys()];
        const found = await native.pathsHere(paths).catch(() => paths.map(() => null));
        const at = Date.now();
        if (known.size > 5000) known.clear();
        paths.forEach((p, i) => known.set(p, { there: found[i] ?? null, at }));
        done(new Map(paths.map((p, i) => [p, found[i] ?? null])));
      }),
    );
  }
  const wait = asking.get(path) ?? all!.then((found) => found.get(path) ?? null);
  asking.set(path, wait);
  return wait;
}
let all: Promise<Map<string, There>> | null = null;

/** Opens a folder, or shows a file in the folder it's in. False when it isn't there any more. */
export const showPath = (path: string) => native.showPath(path).then(() => true, () => (known.delete(path), false));
