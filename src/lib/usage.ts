/** How much of each account's limits is used up. */
import { version } from "../../package.json";
import { isAgy, readLimits } from "./agy";
import { claudeArgs } from "./claude";
import { native } from "./native";
import { capture, probe } from "./runner";
import { useStore } from "./store";
import type { Agent, Filled, Limit, SavedReset, Tokens } from "./types";

type Json = any;
const line = (m: Json) => JSON.stringify(m) + "\n";
const ask = (subtype: string) => line({ type: "control_request", request_id: subtype, request: { subtype } });

const span = (minutes: number): Limit["span"] => (minutes >= 10_080 ? "week" : "short");

interface Usage {
  limits: Limit[];
  resets: SavedReset[];
}

/** Codex counts them all, but may only describe some. */
export function codexResets(r: Json): SavedReset[] {
  const known: SavedReset[] = (Array.isArray(r?.credits) ? r.credits : []).flatMap((c: Json) => (c?.status === "available" ? [{ left: 1, expiresAt: typeof c.expiresAt === "number" ? c.expiresAt * 1000 : undefined }] : []));
  const more = (Number(r?.availableCount) || 0) - known.length;
  return more > 0 ? [...known, { left: more }] : known;
}

/** Claude Code has a place for them in its answer, under this name, and leaves it empty when there's nothing to say. We only read what it gives us. */
export function claudeResets(r: Json): SavedReset[] {
  if (!r?.eligible || !Array.isArray(r.grants)) return [];
  return r.grants.flatMap((g: Json) => (g && !g.paused && Number.isInteger(g.resets_left) && g.resets_left > 0 ? [{ left: g.resets_left, expiresAt: Date.parse(g.ends_at) || undefined }] : []));
}

/** How many can still be used, and when the first of them runs out. */
export function resetsLeft(all: SavedReset[] | undefined, now = Date.now()) {
  const good = (all ?? []).filter((r) => !r.expiresAt || r.expiresAt > now);
  const ends = good.flatMap((r) => r.expiresAt ?? []);
  return { left: good.reduce((n, r) => n + r.left, 0), next: ends.length ? Math.min(...ends) : undefined };
}

const READ: Partial<Record<Agent["driver"], { args: (a: Agent) => string[]; input: string; read: (m: Json) => Usage | undefined }>> = {
  claude: {
    args: (a) => [...claudeArgs(a), "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--strict-mcp-config"],
    input: ask("initialize") + ask("get_usage"),
    read(m) {
      if (m.response?.request_id !== "get_usage") return;
      const r = m.response.response?.rate_limits;
      const windows: [Limit["span"], Json][] = [["short", r?.five_hour], ["week", r?.seven_day]];
      return {
        limits: windows.flatMap(([s, w]) => (typeof w?.utilization === "number" ? [{ span: s, used: w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : undefined }] : [])),
        resets: claudeResets(r?.cedar_ember),
      };
    },
  },
  codex: {
    args: (a) => [...a.args, "app-server"],
    input: line({ id: 0, method: "initialize", params: { clientInfo: { name: "foresail", title: "Foresail", version } } }) + line({ method: "initialized" }) + line({ id: 1, method: "account/rateLimits/read" }),
    read(m) {
      if (m.id !== 1) return;
      const r = m.result?.rateLimits;
      return {
        limits: [r?.primary, r?.secondary].flatMap((w) => (typeof w?.usedPercent === "number" ? [{ span: span(w.windowDurationMins ?? 0), used: w.usedPercent, resetsAt: w.resetsAt ? w.resetsAt * 1000 : undefined }] : [])),
        resets: codexResets(m.result?.rateLimitResetCredits),
      };
    },
  },
};

let last = 0;
let again = 0;
/** agy starts everything it has just to answer this, so it's only asked now and then, or when someone is looking. */
let lastAgy = 0;

/** Reads the limits again, at most once a minute. A call that comes too soon is made up for later. */
export async function refreshUsage(looking = false) {
  const wait = last + 60_000 - Date.now();
  if (wait > 0) {
    if (!again) again = window.setTimeout(() => ((again = 0), refreshUsage(looking)), wait);
    return;
  }
  last = Date.now();
  const { agents, found } = useStore.getState();
  const cwd = await native.dataDir();
  const askAgy = looking || Date.now() - lastAgy > 15 * 60_000;
  if (askAgy) lastAgy = Date.now();
  await Promise.all(
    agents.map(async (a) => {
      const how = READ[a.driver];
      if (a.server || !found[a.command] || !(how || (askAgy && isAgy(a)))) return;
      const read = !how ? { limits: readLimits(await capture(a.command, ["usage", "--json"], cwd)), resets: [] } : await probe({ command: a.command, args: how.args(a), cwd, input: how.input, keepOpen: true }, how.read);
      const limits = read?.limits;
      if (limits) useStore.setState((s) => ({ limits: { ...s.limits, [a.id]: limits }, resets: { ...s.resets, [a.id]: read.resets } }));
    }),
  );
}

/** Long enough that shrinking it saves a good deal: more than half full, or a lot to read again for every message. */
export const isLong = (f: Filled | undefined) => !!f && (f.size >= 150_000 || (!!f.room && f.size / f.room >= 0.6));

export const totalOf = (t: Tokens) => t.fresh + t.reused + t.written;

export const addTokens = (a: Tokens | undefined, b: Tokens): Tokens => ({ fresh: (a?.fresh ?? 0) + b.fresh, reused: (a?.reused ?? 0) + b.reused, written: (a?.written ?? 0) + b.written });

/** A number of tokens the way someone would type it, exactly. */
export const shortly = (n: number) => (n >= 1_000_000 && n % 10_000 === 0 ? `${n / 1_000_000}M` : n % 100 === 0 ? `${n / 1000}k` : String(n));

export const count = (n: number) => (n < 1000 ? String(n) : n < 999_500 ? `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k` : `${(n / 1_000_000).toFixed(1)}M`);
