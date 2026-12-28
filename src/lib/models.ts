import { problemWith, readyAt } from "./catalog";
import { version } from "../../package.json";
import { isAgy, readModels } from "./agy";
import { checkTools, claudeArgs, loadExtras } from "./claude";
import { native } from "./native";
import { loadProvider, serverFor } from "./providers";
import { capture, probe } from "./runner";
import { useStore } from "./store";
import { refreshUsage } from "./usage";
import type { Agent, Catalog, Model } from "./types";

type Json = any;

/** What to send an agent so it lists its models, and how to spot the answer. */
const QUESTIONS: Partial<Record<Agent["driver"], { args: string[]; input: Json[]; read: (m: Json) => Catalog | undefined }>> = {
  claude: {
    // No connected tools: they take time to start and aren't needed for this.
    args: ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--strict-mcp-config"],
    input: [{ type: "control_request", request_id: "models", request: { subtype: "initialize" } }],
    read(m) {
      const r = m.type === "control_response" && m.response?.response;
      if (!r?.models) return;
      return {
        commands: r.commands?.map((c: Json) => ({ name: c.name, hint: c.description?.split(/(?<=[.!?])\s|\n/)[0], args: c.argumentHint || undefined })),
        plan: r.account?.subscriptionType,
        models: r.models.map((x: Json): Model => ({
          id: x.value === "default" ? "" : x.value,
          name: x.value === "default" ? "Default" : x.displayName,
          // The rest of the description repeats prices and names shown elsewhere.
          hint: x.description?.split(" · ").slice(0, 2).join(". ") || undefined,
          older: /^claude-.*\d/.test(x.value),
          efforts: x.supportsEffort ? x.supportedEffortLevels : undefined,
        })),
      };
    },
  },
  codex: {
    args: ["app-server"],
    input: [
      { id: 0, method: "initialize", params: { clientInfo: { name: "foresail", title: "Foresail", version } } },
      { method: "initialized" },
      { id: 1, method: "model/list", params: {} },
    ],
    read(m) {
      if (m.id !== 1 || !Array.isArray(m.result?.data)) return;
      const models = m.result.data.filter((x: Json) => !x.hidden).map((x: Json): Model => ({
        id: x.model ?? x.id,
        name: x.displayName ?? x.id,
        hint: x.description || undefined,
        efforts: x.supportedReasoningEfforts?.map((e: Json) => e.reasoningEffort ?? e),
      }));
      const usual = m.result.data.find((x: Json) => x.isDefault);
      const efforts = models.find((x: Model) => x.id === (usual?.model ?? usual?.id))?.efforts;
      return { models: [{ id: "", name: "Default", hint: "Whatever Codex is set to use", efforts }, ...models] };
    },
  },
};

/** Asks one agent what it offers when started in `cwd`. */
async function ask(agent: Agent, cwd: string) {
  if (problemWith(agent, readyAt(useStore.getState(), cwd))) return;
  if (isAgy(agent)) return readModels(await capture(agent.command, ["models"], cwd));
  const q = QUESTIONS[agent.driver];
  if (!q) return;
  return probe(
    { onPc: true, command: agent.command, args: [...(agent.driver === "claude" ? claudeArgs(agent) : agent.args), ...q.args], cwd, input: q.input.map((l) => JSON.stringify(l) + "\n").join(""), keepOpen: true, ...serverFor(agent) },
    q.read,
  );
}

/** Asks one agent which models its account can use. The last known list stays until a new one arrives. */
export async function loadModels(agent: Agent) {
  if (agent.server) return loadProvider(agent);
  const answer = await ask(agent, await native.dataDir());
  if (answer) useStore.setState((s) => ({ catalogs: { ...s.catalogs, [agent.id]: answer } }));
}

const asked = new Set<string>();

/** Reads the commands an agent has in one folder, once each time the app runs. */
export async function loadCommands(agent: Agent, cwd: string) {
  const key = `${agent.id} ${cwd}`;
  if (agent.driver !== "claude" || asked.has(key)) return;
  asked.add(key);
  const answer = await ask(agent, cwd);
  if (answer?.commands) useStore.setState((s) => ({ commands: { ...s.commands, [key]: answer.commands! } }));
  else asked.delete(key);
}

/** Finds which agents are installed, then what each one offers. */
export async function findAgents() {
  const { agents } = useStore.getState();
  useStore.setState({ found: await native.find([...new Set(agents.map((a) => a.command))]) });
  await loadExtras().catch((e) => console.error("Couldn't read Claude's tools and skills", e));
  // Not after the models, or one slow agent would hold up everyone's limits.
  refreshUsage();
  await Promise.all(agents.map(loadModels));
  if (!useStore.getState().tools.length) await checkTools(false);
}
