import { isRemote } from "./places";
import type { State } from "./store";
import { usualModel } from "./providers";
import { takesTools } from "./tools";
import type { Agent, Catalog, Model } from "./types";

/** Why an agent can't be used yet, in a few words. */
type Ready = { found: Record<string, string | null>; keys: Record<string, string>; away?: boolean };

/** What's known about agents, for `problemWith`. They always run on this PC. For a folder elsewhere they need the app's tools to reach it. */
export const readyAt = ({ found, keys }: Pick<State, "found" | "keys">, path = ""): Ready => ({ found, keys, away: isRemote(path) });

export const problemWith = (agent: Agent | undefined, { found, keys, away }: Ready) =>
  !agent ? "" : found[agent.command] === null ? "Not installed" : away && !takesTools(agent) ? "Can't work over SSH" : !agent.server ? "" : keys[agent.id] === "none" ? "Needs a key" : keys[agent.id] === "refused" ? "Key not accepted" : "";

/** Everything the agent reported, plus any models added by hand. */
export function modelsOf(agent: Agent | undefined, catalogs: Record<string, Catalog>): Model[] {
  if (!agent) return [];
  const known = catalogs[agent.id]?.models ?? [{ id: "", name: "Default", hint: `Whatever ${agent.name} is set to use` }];
  const all: Model[] = [...known, ...agent.models.filter((m) => !known.some((k) => k.id === m)).map((id) => ({ id, name: id }))].filter((m) => m.id || !agent.server);
  if (!agent.server) return all;
  for (const m of all) if (!m.efforts && catalogs[agent.id]?.efforts?.[m.id]?.length) all[all.indexOf(m)] = { ...m, efforts: catalogs[agent.id].efforts![m.id] };
  const usual = all.find((m) => m.id === usualModel(agent, catalogs));
  return [{ id: "", name: "Default", hint: usual?.name, efforts: usual?.efforts }, ...all];
}

/** The effort levels a model allows, lowest first. Empty when it has none to pick. */
export const effortsOf = (agent: Agent | undefined, model: string, catalogs: Record<string, Catalog>) =>
  modelsOf(agent, catalogs).find((m) => m.id === model)?.efforts ?? [];

/** The chosen effort, or the model's own default when it doesn't allow that one. */
export const allowedEffort = (effort: string | undefined, agent: Agent | undefined, model: string, catalogs: Record<string, Catalog>) =>
  effort && effortsOf(agent, model, catalogs).includes(effort) ? effort : "";

const NAMES: Record<string, string> = { none: "Off", xhigh: "Extra high" };
export const effortName = (effort: string) => NAMES[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1);
