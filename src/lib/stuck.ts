/** Notices an agent that keeps doing something that fails the same way, which only uses up tokens. */
import type { Item } from "./types";

/** This many times is one too many. */
export const TOO_MANY = 3;

type Tool = Extract<Item, { kind: "tool" }>;

/** Times and dates change on every run without anything being different. Counts, such as of failing tests, do matter. */
const same = (output = "") => output.replace(/\d{4}-\d\d-\d\d[T ][\d:.,]+Z?|\b\d+(\.\d+)?\s?m?s\b|\b\d\d:\d\d(:\d\d)?([.,]\d+)?\b|\b(duration_ms|time:?)\s+[\d.]+/gi, "#").replace(/\s+/g, " ").trim().slice(-4000);

/** The thing it's stuck on, if it is. Only what happened after `items` last said so counts. */
export function stuckOn(items: Item[]): { tool: Tool; times: number } | undefined {
  const tools = items.slice(items.findLastIndex((i) => i.kind === "stuck" || i.kind === "user") + 1).filter((i): i is Tool => i.kind === "tool" && i.state !== "running");
  const last = tools.at(-1);
  if (last?.state !== "failed" || !last.detail) return;
  const alike = tools.filter((t) => t.label === last.label && t.detail === last.detail);
  // Once it works, or fails in another way, that's progress.
  let times = 0;
  for (const t of alike.reverse()) {
    if (t.state !== "failed" || same(t.output) !== same(last.output)) break;
    times++;
  }
  return times >= TOO_MANY ? { tool: last, times } : undefined;
}

/** The same, for the chat. */
export const stuckText = ({ times, told, what }: Extract<Item, { kind: "stuck" }>) => `${told ? "Failed" : "This may be stuck. It failed"} ${times} times in the same way${told ? ", so Foresail told it to try something else" : ""}: ${what}`;

export const nudge = (what: string, times: number) =>
  `This has now failed ${times} times in the same way: ${what.length > 200 ? `${what.slice(0, 200)}…` : what}\n\nDon't try it again as it is. Work out the cause from the error first, or take a different approach. If you can't get past it, stop and say what's in the way.`;
