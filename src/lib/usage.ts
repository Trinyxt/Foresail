/** How much of each account's limits is used up. */
import { version } from "../../package.json";
import { isAgy, readLimits } from "./agy";
import { claudeArgs } from "./claude";
import { native } from "./native";
import { capture, probe } from "./runner";
import { useStore } from "./store";
import type { Agent, Filled, Limit, Tokens } from "./types";

type Json = any;
const line = (m: Json) => JSON.stringify(m) + "\n";
const ask = (subtype: string) => line({ type: "control_request", request_id: subtype, request: { subtype } });

const span = (minutes: number): Limit["span"] => (minutes >= 10_080 ? "week" : "short");

const READ: Partial<Record<Agent["driver"], { args: (a: Agent) => string[]; input: string; read: (m: Json) => Limit[] | undefined }>> = {
  claude: {
    args: (a) => [...claudeArgs(a), "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--strict-mcp-config"],
    input: ask("initialize") + ask("get_usage"),
    read(m) {
      if (m.response?.request_id !== "get_usage") return;
      const r = m.response.response?.rate_limits;
      const windows: [Limit["span"], Json][] = [["short", r?.five_hour], ["week", r?.seven_day]];
      return windows.flatMap(([s, w]) => (typeof w?.utilization === "number" ? [{ span: s, used: w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : undefined }] : []));
    },
  },
  codex: {
    args: (a) => [...a.args, "app-server"],
    input: line({ id: 0, method: "initialize", params: { clientInfo: { name: "foresail", title: "Foresail", version } } }) + line({ method: "initialized" }) + line({ id: 1, method: "account/rateLimits/read" }),
    read(m) {
      if (m.id !== 1) return;
      const r = m.result?.rateLimits;
      return [r?.primary, r?.secondary].flatMap((w) => (typeof w?.usedPercent === "number" ? [{ span: span(w.windowDurationMins ?? 0), used: w.usedPercent, resetsAt: w.resetsAt ? w.resetsAt * 1000 : undefined }] : []));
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
      const limits = !how ? readLimits(await capture(a.command, ["usage", "--json"], cwd)) : await probe({ command: a.command, args: how.args(a), cwd, input: how.input, keepOpen: true }, how.read);
      if (limits) useStore.setState((s) => ({ limits: { ...s.limits, [a.id]: limits } }));
    }),
  );
}

/** Long enough that shrinking it saves a good deal: more than half full, or a lot to read again for every message. */
export const isLong = (f: Filled | undefined) => !!f && (f.size >= 150_000 || (!!f.room && f.size / f.room >= 0.6));

export const totalOf = (t: Tokens) => t.fresh + t.reused + t.written;

export const addTokens = (a: Tokens | undefined, b: Tokens): Tokens => ({ fresh: (a?.fresh ?? 0) + b.fresh, reused: (a?.reused ?? 0) + b.reused, written: (a?.written ?? 0) + b.written });

export const count = (n: number) => (n < 1000 ? String(n) : n < 999_500 ? `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k` : `${(n / 1_000_000).toFixed(1)}M`);
