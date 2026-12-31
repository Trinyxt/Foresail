/** What goes wrong between an agent and the service it uses, while it keeps trying. Kept by run, so it's gone with it. */

interface Trouble {
  /** How often it failed in a row, going by what came past on this PC. */
  tries: number;
  /** The agent's own count, when it keeps one. */
  attempt?: number;
  of?: number;
  next?: number;
  status?: number;
  said?: string;
}

const all = new Map<string, Trouble>();

/** What the server answered. No tries means that it works again. */
export function answered(run: string, { tries, status, said }: { tries: number; status: number; said?: string | null }) {
  const now = all.get(run);
  // An agent with its own count also says when it's over.
  if (tries) all.set(run, { ...now, tries, status, said: said || undefined });
  else if (!now?.attempt) all.delete(run);
}

/** What the agent says about it, before it waits for a moment. */
export function retries(run: string, m: { attempt?: number; max_retries?: number; retry_delay_ms?: number; error_status?: number | null }) {
  const now = all.get(run);
  all.set(run, { tries: 0, ...now, attempt: m.attempt, of: m.max_retries, next: Date.now() + (m.retry_delay_ms ?? 0), status: now?.status ?? m.error_status ?? 0 });
}

export const worksAgain = (run: string) => void all.delete(run);

const reason = (s: number) =>
  s === 0 ? "can't be reached"
  : s === 204 ? "sent an empty reply"
  : s === 200 ? "broke off halfway through its answer"
  : s === 401 || s === 403 ? "didn't accept the key"
  : s === 402 ? "says there's no credit left"
  : s === 404 ? "doesn't have this model or address"
  : s === 408 || s === 504 || s === 524 ? "took too long to answer"
  : s === 429 ? "is getting too many requests"
  : s === 503 || s === 529 ? "is overloaded"
  : s >= 500 ? "has a problem"
  : "turned this down";

export function retryOf(run: string | undefined, name: string) {
  const t = run && all.get(run);
  if (!t) return;
  const { status = 0, said, next, of } = t;
  return { what: `Retrying, ${t.attempt ?? t.tries}${of ? ` of ${of}` : ""}`, why: `${name} ${reason(status)}${status && status !== 200 && status !== 204 ? ` (${status})` : ""}`, said, next };
}
