/** Services added with the person's own API key. Claude Code or Codex does the work, talking to that service instead of its own. */
import { native, type StartOptions } from "./native";
import { withSizes } from "./sizes";
import { useStore } from "./store";
import type { Agent, Catalog, Model, Server } from "./types";

type Json = any;

export const PRESETS: { name: string; url: string; kind: Server["kind"] }[] = [
  { name: "Anthropic", url: "https://api.anthropic.com", kind: "anthropic" },
  { name: "OpenAI", url: "https://api.openai.com/v1", kind: "openai" },
  { name: "OpenRouter", url: "https://openrouter.ai/api", kind: "anthropic" },
];

/** Claude Code adds /v1 itself and Codex doesn't, so either way of writing the address works. */
export function tidyUrl(url: string, kind: Server["kind"]) {
  const base = url.trim().replace(/\/+$/, "").replace(/\/(messages|responses|chat\/completions|models)$/, "");
  if (kind === "anthropic") return base.replace(/\/v1$/, "");
  return /^https?:\/\/[^/]+$/.test(base) ? `${base}/v1` : base;
}

const price = (n: number) => `$${n >= 0.1 ? n.toFixed(2) : Number(n.toPrecision(2))}`;
const LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
/** Claude Code has no way to ask for the lowest two. */
const levelsFor = (kind: Server["kind"]) => (kind === "anthropic" ? LEVELS.slice(2) : LEVELS);
const NOT_CHAT = /image|embed|whisper|tts|audio|dall-e|moderation|realtime|transcribe|sora|rerank/i;

const NAMES = ["reasoning_efforts", "reasoning_levels", "supported_reasoning_efforts", "supported_reasoning_levels", "effort_levels", "efforts"];

/** The effort levels in a server's answer: a list of models that each have theirs, or the levels by model. Nothing when there are none in it. */
export function readEfforts(body: string, kind: Server["kind"]): Record<string, string[]> | undefined {
  let all: Json;
  try {
    all = JSON.parse(body);
  } catch {
    return;
  }
  const list = [all, all?.data, all?.models].find(Array.isArray);
  const rows: [unknown, unknown][] = list ? list.map((m: Json) => [m?.id ?? m?.model, NAMES.map((n) => m?.[n]).find(Array.isArray)]) : Object.entries(all?.data ?? all?.models ?? all ?? {});
  const found = rows.flatMap(([id, levels]): [string, string[]][] => {
    if (typeof id !== "string" || !Array.isArray(levels)) return [];
    const said = levels.map((l) => String(l?.effort ?? l?.level ?? l).toLowerCase());
    return [[id, levelsFor(kind).filter((l) => said.includes(l))]];
  });
  return found.length ? Object.fromEntries(found) : undefined;
}

/** What a server says about effort wins over what a model's name suggests. */
const withEfforts = (catalog: Catalog, efforts: Catalog["efforts"]): Catalog =>
  efforts ? { ...catalog, efforts, models: catalog.models.map((m) => (efforts[m.id] ? { ...m, efforts: efforts[m.id].length ? efforts[m.id] : undefined } : m)) } : catalog;

/** Asks for the effort levels. Throws when the address that was filled in doesn't have any. */
async function effortsFrom({ id, server }: Agent, list: string) {
  const { kind, url, efforts } = server!;
  if (!efforts) {
    const listed = readEfforts(list, kind);
    if (listed || PRESETS.some((p) => p.url === url)) return listed;
    const answer = await native.providerEfforts(id).catch(() => null);
    return answer?.status === 200 ? readEfforts(answer.body, kind) : undefined;
  }
  const answer = await native.providerEfforts(id, efforts);
  const found = answer?.status === 200 ? readEfforts(answer.body, kind) : undefined;
  if (!found) throw answer && answer.status !== 200 ? `The address for reasoning levels answered with an error (${answer.status}). Check it, or leave it empty.` : "There are no reasoning levels at that address. Check it, or leave it empty.";
  return found;
}

function read(body: string): Catalog {
  const list: Json[] = body ? (JSON.parse(body).data ?? []) : [];
  const models = list
    .filter((m) => typeof m.id === "string" && !NOT_CHAT.test(m.id) && !(m.architecture?.output_modalities && !m.architecture.output_modalities.includes("text")))
    .map((m): Model => {
      const cost = [m.input_price_usd ?? m.pricing?.prompt * 1e6, m.output_price_usd ?? m.pricing?.completion * 1e6];
      return {
        id: m.id,
        name: m.display_name ?? m.name ?? m.id,
        group: m.id.includes("/") ? m.id.split("/")[0].replace(/^~/, "") : /^(system|user-|openai-internal|library)/.test(m.owned_by ?? "system") ? undefined : m.owned_by,
        hint: cost.every((c) => c >= 0) ? `${price(cost[0])} in, ${price(cost[1])} out per million tokens` : undefined,
        efforts: /claude-(opus|sonnet|fable|haiku)|gpt-[5-9]/.test(m.id) ? LEVELS.slice(2, 5) : undefined,
        room: m.context_length ?? m.max_input_tokens,
        sees: Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities.includes("image") : undefined,
      };
    });
  const groups = [...new Set(models.map((m) => m.group))];
  if (groups.length < 2) return { models: models.map((m) => ({ ...m, group: undefined })) };
  return { models: models.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)) };
}

/** What "Default" stands for: the one that was picked for it, the first model typed in by hand, or else a sensible everyday one. */
export function usualModel(agent: Agent, catalogs = useStore.getState().catalogs) {
  const known = catalogs[agent.id]?.models ?? [];
  return agent.defaultModel ?? agent.models[0] ?? (known.find((m) => /claude-sonnet-/.test(m.id)) ?? known.find((m) => /gpt-[\d.]+-sol/.test(m.id)) ?? known[0])?.id;
}

const keep = (id: string, catalog: Catalog) => useStore.setState((s) => ({ keys: { ...s.keys, [id]: "ready" }, catalogs: { ...s.catalogs, [id]: catalog } }));

/** Reads a provider's models again. When it can't be reached, the last known list stays. */
export async function loadProvider(agent: Agent) {
  const { id } = agent;
  const answer = await native.providerModels(id).catch(() => undefined);
  if (answer?.status === 200) {
    try {
      const catalog = read(answer.body);
      const before = useStore.getState().catalogs[id];
      const [sized, efforts] = await Promise.all([withSizes(catalog, before), effortsFrom(agent, answer.body).catch(() => before?.efforts)]);
      return keep(id, withEfforts(sized, efforts));
    } catch {
      // Not a list of models.
    }
  }
  const state = answer === null ? "none" : answer?.status === 401 ? "refused" : "ready";
  useStore.setState((s) => ({ keys: { ...s.keys, [id]: state } }));
}

/** Tries a provider and keeps its key if it works. Otherwise says what's wrong. */
export async function saveProvider(agent: Agent, key: string): Promise<string | undefined> {
  try {
    const { status, body } = await native.providerSave(agent.id, agent.server!.url, agent.server!.kind, key);
    if (status !== 200) {
      let why = "";
      try {
        const e = JSON.parse(body).error;
        why = typeof e === "string" ? e : (e?.message ?? "");
      } catch {
        // Not every failure comes with a reason.
      }
      const said = why ? ` It said: ${why.slice(0, 200)}` : "";
      return status === 401 || status === 403 ? `${agent.name} didn't accept this key.${said}` : `${agent.name} had a problem (${status}). Try again in a minute.${said}`;
    }
    let catalog: Catalog = { models: [] };
    try {
      catalog = read(body);
    } catch {
      // It has no list the app can read.
    }
    let problem = "";
    const efforts = await effortsFrom(agent, body).catch((e) => void (problem = String(e)));
    keep(agent.id, withEfforts(await withSizes(catalog), efforts || undefined));
    if (problem) return `The key works. ${problem}`;
    if (!catalog.models.length && !agent.models.length) return "The key works, but this server doesn't list its models. Type at least one under Models.";
  } catch (e) {
    return String(e);
  }
}

export async function removeProvider(id: string) {
  await native.providerRemove(id);
  useStore.setState((s) => ({ keys: { ...s.keys, [id]: "none" } }));
}

/** Claude Code takes a size to stay under, and starts this far before it. It doesn't take sizes under 100k. */
const HEADROOM = 33_000;
export const LEAST_COMPACT = 70_000;

/** Has Claude Code sum a chat up at the size that was asked for, or sooner if the model can't hold that much. */
export function compactEnv(env: Record<string, string> = {}): Record<string, string> {
  const { compactAt } = useStore.getState().settings;
  const room = Number(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW) || Infinity;
  return compactAt ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(Math.min(compactAt + HEADROOM, room)) } : {};
}

/** The same for Codex. It also has to be told what a model from another service holds, and then sums up before that's full. */
export function compactArgs(agent: Agent, model?: string) {
  const { compactAt } = useStore.getState().settings;
  const room = roomOf(agent, model);
  return [...(room ? ["-c", `model_context_window=${room}`] : []), ...(compactAt ? ["-c", `model_auto_compact_token_limit=${compactAt}`] : [])];
}

/** How many tokens a model on someone's own service holds, when that's known. */
export const roomOf = (agent: Agent | undefined, model?: string) =>
  agent?.server && useStore.getState().catalogs[agent.id]?.models.find((m) => m.id === (model || usualModel(agent)))?.room;

/** Added to every start of an agent with its own server. The key itself is filled in on the Rust side. */
export function serverFor(agent: Agent, model = ""): Pick<StartOptions, "server" | "env" | "search"> {
  if (!agent.server) return {};
  if (agent.server.kind === "openai") return { server: agent.id };
  const models = useStore.getState().catalogs[agent.id]?.models ?? [];
  const id = model || usualModel(agent);
  const env: Record<string, string> = {};
  // Claude Code picks these itself for names and helpers, so they have to be ones this server has.
  for (const family of ["opus", "sonnet", "haiku", "fable"]) {
    const own = models.find((m) => new RegExp(`(^|/)claude-${family}-`).test(m.id))?.id ?? id;
    if (own) env[`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`] = own;
  }
  // It takes any model it doesn't know for one that holds a million, and would run past the end of a smaller one.
  const room = roomOf(agent, id);
  if (room) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(room);
  return { server: agent.id, env, search: useStore.getState().settings.webSearch };
}

/** Points Codex at the server. Claude Code gets this through its environment instead. */
export const serverArgs = (agent: Agent) =>
  agent.server ? ["model_provider=foresail", "model_providers.foresail.name=Foresail", `model_providers.foresail.base_url=${agent.server.url}`, "model_providers.foresail.env_key=FORESAIL_API_KEY", "model_providers.foresail.wire_api=responses"].flatMap((c) => ["-c", c]) : [];
