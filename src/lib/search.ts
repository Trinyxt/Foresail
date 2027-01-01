import { winOf } from "./frames";
import type { Head, Item } from "./types";

export interface Hit {
  threadId: string;
  itemId: string;
  /** You wrote it, rather than the agent. */
  mine: boolean;
  /** The words around what was found, split so it can be marked. */
  text: [before: string, match: string, after: string];
}

const PER_CHAT = 3;

/** Finds words in what you and the agents wrote, newest first in each chat. Everything typed has to be in the same message. */
export function searchMessages(threads: (Head & { items: Item[] })[], query: string, most = 40): Hit[] {
  const phrase = query.trim().toLowerCase();
  if (phrase.length < 2) return [];
  const words = phrase.split(/\s+/);
  const hits: Hit[] = [];
  for (const { id, items } of threads) {
    let mine = 0;
    for (let n = items.length - 1; n >= 0 && mine < PER_CHAT; n--) {
      const item = items[n];
      if (item.kind !== "user" && item.kind !== "text") continue;
      const low = item.text.toLowerCase();
      // Changing the case can change the length of some letters. Then the places wouldn't line up.
      if (!words.every((w) => low.includes(w))) continue;
      const whole = low.indexOf(phrase);
      const at = whole >= 0 ? whole : low.indexOf(words[0]);
      const end = at + (whole >= 0 ? phrase : words[0]).length;
      const from = Math.max(0, at - 32);
      const tidy = (s: string) => s.replace(/\*\*|`/g, "").replace(/\s+/g, " ");
      hits.push({ threadId: id, itemId: item.id, mine: item.kind === "user", text: [(from ? "…" : "") + tidy(item.text.slice(from, at)).trimStart(), tidy(item.text.slice(at, end)), tidy(item.text.slice(end, end + 140))] });
      mine++;
      if (hits.length >= most) return hits;
    }
  }
  return hits;
}

/** Marks a phrase on the page for a moment. Returns where it is. */
export function mark(root: Element, phrase: string) {
  const find = phrase.trim().toLowerCase();
  const walk = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  // The colours cut code up, so each block of it is read as one.
  const texts: Node[][] = [];
  let block: Element | null = null;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const pre = node.parentElement?.closest("pre") ?? null;
    if (pre && pre === block) texts.at(-1)!.push(node);
    else texts.push([node]);
    block = pre;
  }
  for (const nodes of texts) {
    const at = nodes.map((n) => n.nodeValue).join("").toLowerCase().indexOf(find);
    if (at < 0) continue;
    const range = root.ownerDocument.createRange();
    const place = (n: number): [Node, number] => {
      for (const node of nodes) {
        if (n <= node.nodeValue!.length) return [node, n];
        n -= node.nodeValue!.length;
      }
      return [nodes.at(-1)!, nodes.at(-1)!.nodeValue!.length];
    };
    range.setStart(...place(at));
    range.setEnd(...place(at + find.length));
    const w = winOf(root);
    w.CSS.highlights?.set("found", new w.Highlight(range));
    clearTimeout(timer);
    timer = window.setTimeout(() => w.CSS.highlights?.delete("found"), 4000);
    return range;
  }
}
let timer = 0;
