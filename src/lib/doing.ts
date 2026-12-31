/** What an agent is busy with right now, in a few words. */
import { actorOf, heardAt, runOf } from "./runner";
import { retryOf } from "./retries";
import { useStore } from "./store";
import type { Item, Thread } from "./types";

/** What it's in the middle of writing. None of it shows until it's whole, which can take minutes for a long file. */
const writing = new Map<string, { run: string; what: string; since: number }>();

export const startsWriting = (threadId: string, run: string, kind: "text" | "thinking" | "tool", label = "") =>
  void writing.set(threadId, { run, since: Date.now(), what: kind === "text" ? "Writing" : kind === "thinking" ? "Thinking" : label === "Run" ? "Writing a command" : /^(Write|Edit)$/.test(label) ? "Writing to a file" : label === "Start a subagent" ? "Writing a task for a subagent" : "Getting the next step ready" });
export const stopsWriting = (threadId: string) => void writing.delete(threadId);

const RUNNING: Record<string, string> = { Run: "Running a command", Read: "Reading a file", Write: "Changing a file", Edit: "Changing a file", Search: "Searching files", "Open page": "Opening a page", "Search the web": "Searching the web", "Look at the page": "Looking at the page", "Try the page": "Trying the page", "Start a subchat": "Starting a subchat", "Bring in finished work": "Bringing in finished work" };

/** Steps go by quickly. Ones shorter than this would only flicker. */
const SETTLED = 2_000;
/** From here on it's worth saying that nothing is coming in. */
const QUIET = 2 * 60_000;

type Step = Extract<Item, { kind: "tool" | "helper" }>;

export function busyWith(thread: Pick<Thread, "id" | "items">, now = Date.now()): { what: string; since?: number; quiet?: number; stopsAt?: number; trouble?: { why: string; said?: string; next?: number } } {
  const run = runOf(thread.id);
  const turn = thread.items.slice(thread.items.findLastIndex((i) => i.kind === "user" && !i.steer) + 1);
  const steps = turn.filter((i): i is Step => (i.kind === "tool" || i.kind === "helper") && i.state === "running" && !!i.startedAt);
  const written = writing.get(thread.id);
  const helpers = steps.filter((i) => i.kind === "helper");
  const first = steps.length ? Math.min(...steps.map((i) => i.startedAt!)) : 0;
  const { threads, agents } = useStore.getState();
  const { auto, model, team, startedAt, agentId } = threads.find((t) => t.id === thread.id) ?? {};
  const retry = retryOf(run, agents.find((a) => a.id === (actorOf(thread.id) ?? agentId))?.name ?? "The service");
  if (retry) return { what: retry.what, trouble: retry };
  // Asking which model to use is the first thing that happens.
  if (auto && !model && !team) return { what: "Picking a model", since: startedAt };
  const [what, since] =
    written && written.run === run ? [written.what, written.since]
    : !steps.length ? ["Working"]
    : helpers.length === steps.length ? [helpers.length > 1 ? `Waiting for ${helpers.length} subagents` : "Waiting for a subagent", first]
    : steps.length > 1 ? [`Doing ${steps.length} things at once`, first]
    : [(steps[0].kind === "tool" && RUNNING[steps[0].label]) || "Using a tool", first];
  const quiet = now - (heardAt(thread.id) ?? now);
  const { quietLimit } = useStore.getState().settings;
  return { ...(since && now - since >= SETTLED ? { what, since } : { what: "Working" }), ...(quiet >= QUIET && { quiet, ...(quietLimit && { stopsAt: quietLimit * 60_000 }) }) };
}
