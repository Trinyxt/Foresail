import assert from "node:assert/strict";
import { after, test } from "node:test";
import { answers, chat, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

after(() => server.close());
const [sizes, providers] = await Promise.all(["sizes", "providers"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
const idle = () => !["working", "waiting"].includes(chat("c").status);

test("a model is found however a service writes its name", () => {
  const list = sizes.readSizes([["z-ai/glm-9.3", 500_000], ["z-ai/glm-9.3:free", 90_000], ["x/glm-9.3", 400_000], ["a/ember-1.1", 1_000_000], ["o/big-6", 900_000], ["n/none-1", 0]]);
  const of = (id) => sizes.sizeOf(id, list);
  assert.deepEqual(["glm-9.3", "z-ai/GLM-9-3", "glm-9.3:free", "ember-1.1-fast", "ember-1.1-fast-1214"].map(of), [400_000, 400_000, 400_000, 1_000_000, 1_000_000]);
  assert.deepEqual(["big-6-mini", "big-7", "none-1", "fast", ""].map(of), [undefined, undefined, undefined, undefined, undefined], "nothing is guessed");
});

const service = (kind) => ({ id: "own", name: "Own", driver: kind === "anthropic" ? "claude" : "codex", command: "x", color: "#888", args: [], models: [], server: { url: "http://127.0.0.1:1", kind } });

async function started(kind, model) {
  fresh({ agentId: "own", model });
  store.useStore.setState((s) => ({ agents: [...s.agents.filter((a) => a.id !== "own"), service(kind)] }));
  await providers.loadProvider(service(kind));
  rust.agent = () => {};
  runner.send("c", "go");
  await until(() => rust.calls.some(([n]) => n === "agent_start"));
  const start = rust.calls.find(([n]) => n === "agent_start")[1];
  runner.stop("c");
  await until(idle);
  return start;
}

test("agents are told what a service's model holds, so they shrink the chat in time", async () => {
  answers.provider_models = () => ({ status: 200, body: JSON.stringify({ data: [{ id: "says-1", context_length: 128_000 }, { id: "ember-1.1-fast" }, { id: "odd-1" }] }) });
  answers.model_sizes = () => [["a/ember-1.1", 500_000]];
  const window = async (model) => (await started("anthropic", model)).env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  assert.deepEqual([await window("says-1"), await window("ember-1.1-fast"), await window("odd-1")], ["128000", "500000", undefined]);
  assert.equal((await started("anthropic", "odd-1")).search, true);
  store.setSettings({ webSearch: false });
  assert.equal((await started("anthropic", "odd-1")).search, false);
  store.setSettings({ webSearch: true });
  store.setSettings({ compactAt: 300_000 });
  assert.deepEqual([await window("says-1"), await window("ember-1.1-fast")], ["128000", "333000"]);
  store.setSettings({ compactAt: 0 });
  assert.ok((await started("openai", "ember-1.1-fast")).args.join(" ").includes("-c model_context_window=500000"));
  assert.ok(!(await started("openai", "odd-1")).args.join(" ").includes("model_context_window"));
  answers.model_sizes = () => { throw "offline"; };
  await providers.loadProvider(service("openai"));
  assert.equal(store.useStore.getState().catalogs.own.models.find((m) => m.id === "ember-1.1-fast").room, 500_000);
});

test("how full a chat is goes up while the agent works", async () => {
  fresh();
  let say, exit;
  rust.agent = (o) => ({ say, exit } = o);
  runner.send("c", "go");
  await until(() => say);
  const step = (uuid, n) => say({ type: "assistant", uuid, message: { id: uuid, model: "m", usage: { input_tokens: n }, content: [{ type: "text", text: uuid }] } });
  const filled = () => Object.values(chat("c").filled ?? {})[0];
  say({ type: "system", subtype: "init", session_id: "s1" });
  step("a", 5_000);
  await until(() => filled()?.size === 5_000);
  step("b", 9_000);
  await until(() => filled()?.size === 9_000);
  assert.ok(!idle());
  say({ type: "system", subtype: "compact_boundary" });
  await until(() => !filled());
  step("c", 2_000);
  await until(() => filled()?.size === 2_000);
  say({ type: "result", subtype: "success", result: "c", usage: {}, modelUsage: { m: { contextWindow: 200_000 } } });
  exit();
  await until(idle);
  await sleep(20);
  assert.deepEqual(filled(), { size: 2_000, room: 200_000 });
});
