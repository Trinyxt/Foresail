/** Pointing at a file with "@", so the agent doesn't have to look for it. */

/** The "@" being typed just before the cursor, and what has been typed after it. Paths with spaces go in quotes. */
export function mentionAt(text: string, caret: number) {
  if (text.startsWith("!")) return null;
  const [, all, quoted, bare] = /(?:^|[\s(])(@(?:"([^"\n]*)|([^\s@"]*)))$/.exec(text.slice(0, caret)) ?? [];
  return all == null ? null : { typed: quoted ?? bare, from: caret - all.length };
}

/** The folder being looked through, once a path from a drive or from home is typed. */
export const folderIn = (typed: string) => (/^(?:~|[a-z]:)[\\/]/i.test(typed) ? typed.slice(0, Math.max(typed.lastIndexOf("/"), typed.lastIndexOf("\\")) + 1) : "");

const plain = (path: string) => path.toLowerCase().replaceAll("\\", "/");
/** Where the name starts. Folders end with a slash of their own. */
export const nameFrom = (path: string) => plain(path).replace(/\/$/, "").lastIndexOf("/") + 1;

/** The files that fit best: by name first, then by folder. `inOrder` keeps ones that fit equally well as they came. */
export function matchFiles(files: string[], typed: string, most = 50, inOrder = false) {
  const want = plain(typed);
  const rank = (path: string) => {
    const p = plain(path);
    const name = p.slice(nameFrom(path));
    return name === want ? 0 : name.startsWith(want) ? 1 : name.includes(want) ? 2 : p.includes(want) ? 3 : 4;
  };
  const depth = (p: string) => plain(p).split("/").length;
  return files
    .map((path) => ({ path, rank: rank(path) }))
    .filter((f) => f.rank < (inOrder ? 3 : 4))
    .sort((a, b) => a.rank - b.rank || (inOrder ? 0 : depth(a.path) - depth(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path)))
    .slice(0, most)
    .map((f) => f.path);
}

/** The message with that file in it, and where the cursor goes. A folder stays open, to pick something inside. */
export function putMention(text: string, from: number, caret: number, path: string) {
  const open = /[\\/]$/.test(path);
  const quote = /\s/.test(path) ? '"' : "";
  const before = `${text.slice(0, from)}@${quote}${path}${open ? "" : `${quote} `}`;
  return { text: before + (open ? text.slice(caret) : text.slice(caret).replace(/^"? ?/, "")), caret: before.length };
}
