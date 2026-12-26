/** Pointing at a file with "@", so the agent doesn't have to look for it. */

/** The "@" being typed just before the cursor, and what has been typed after it. */
export function mentionAt(text: string, caret: number) {
  if (text.startsWith("!")) return null;
  const typed = /(?:^|[\s(])@([^\s@"]*)$/.exec(text.slice(0, caret))?.[1];
  return typed == null ? null : { typed, from: caret - typed.length - 1 };
}

/** The files that fit best: by name first, then by folder. */
export function matchFiles(files: string[], typed: string, most = 50) {
  const want = typed.toLowerCase().replaceAll("\\", "/");
  const rank = (path: string) => {
    const p = path.toLowerCase();
    const name = p.slice(p.lastIndexOf("/") + 1);
    return name === want ? 0 : name.startsWith(want) ? 1 : name.includes(want) ? 2 : p.includes(want) ? 3 : 4;
  };
  const depth = (p: string) => p.split("/").length;
  return files
    .map((path) => ({ path, rank: rank(path) }))
    .filter((f) => f.rank < 4)
    .sort((a, b) => a.rank - b.rank || depth(a.path) - depth(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, most)
    .map((f) => f.path);
}

/** The message with that file in it, and where the cursor goes. */
export function putMention(text: string, from: number, caret: number, path: string) {
  const before = `${text.slice(0, from)}@${/\s/.test(path) ? `"${path}"` : path} `;
  return { text: before + text.slice(caret).replace(/^ /, ""), caret: before.length };
}
