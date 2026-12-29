import assert from "node:assert/strict";
import { after, test } from "node:test";
import { answers, server, store } from "./app.mjs";

after(() => server.close());
const { loadProvider, readEfforts, saveProvider } = await server.ssrLoadModule("/src/lib/providers.ts");
const { effortsOf } = await server.ssrLoadModule("/src/lib/catalog.ts");

const agent = (efforts, kind = "anthropic", url = "https://a.test") => ({ id: "own", name: "Own", color: "#fff", driver: "claude", command: "claude", args: [], models: ["typed"], defaultModel: "glm", server: { url, kind, efforts } });
const LIST = JSON.stringify({ data: [{ id: "glm" }, { id: "claude-opus-9" }, { id: "gpt-9" }, { id: "plain" }] });
const LEVELS = JSON.stringify({ data: [{ id: "glm", reasoning_efforts: ["max", "none", "low"] }, { id: "claude-opus-9", reasoning_efforts: ["low", "max"] }, { id: "plain", reasoning_efforts: [] }, { id: "typed", reasoning_efforts: ["high"] }] });
const of = (a, model) => effortsOf(a, model, store.useStore.getState().catalogs);
let asked = [];
function serve(levels, status = 200, list = LIST) {
  asked = [];
  answers.provider_models = () => ({ status: 200, body: list });
  answers.provider_save = () => ({ status: 200, body: list });
  answers.provider_efforts = (a) => (asked.push(a.url), { status, body: levels });
}

test("levels are read however a server lists them", () => {
  const want = { a: ["low", "high"] };
  for (const body of [{ data: [{ id: "a", reasoning_levels: ["high", "low"] }] }, [{ id: "a", efforts: [{ effort: "low" }, { effort: "HIGH" }] }], { models: [{ model: "a", effort_levels: ["low", "high", "silly"] }] }, { a: ["low", "high"] }]) assert.deepEqual(readEfforts(JSON.stringify(body), "openai"), want);
  assert.deepEqual(readEfforts(JSON.stringify({ a: ["none", "minimal", "low"] }), "openai"), { a: ["none", "minimal", "low"] });
  assert.deepEqual(readEfforts(JSON.stringify({ a: ["none", "minimal", "low"] }), "anthropic"), { a: ["low"] });
  for (const body of ["", "<html>", "null", "3", "{}", LIST, '{"error":{"message":"no"}}']) assert.equal(readEfforts(body, "openai"), undefined, body);
});

test("each model gets the levels its server lists, and the rest are guessed as before", async () => {
  serve(LEVELS);
  const a = agent();
  await loadProvider(a);
  assert.deepEqual(asked, [undefined]);
  assert.deepEqual(of(a, "glm"), ["low", "max"]);
  assert.deepEqual(of(a, ""), ["low", "max"]);
  assert.deepEqual(of(a, "claude-opus-9"), ["low", "max"]);
  assert.deepEqual(of(a, "typed"), ["high"]);
  assert.deepEqual(of(a, "plain"), []);
  assert.deepEqual(of(a, "gpt-9"), ["low", "medium", "high"]);
});

test("a server without a list still works", async () => {
  serve("{}", 404);
  const a = agent();
  assert.equal(await saveProvider(a, "k"), undefined);
  assert.deepEqual(of(a, "claude-opus-9"), ["low", "medium", "high"]);
  assert.deepEqual(of(a, "glm"), []);
  // The big ones are known not to have one.
  serve(LEVELS);
  await loadProvider(agent(undefined, "anthropic", "https://openrouter.ai/api"));
  assert.deepEqual(asked, []);
});

test("an address that was filled in is used, and a wrong one is pointed out", async () => {
  serve(LEVELS);
  const a = agent("https://a.test/levels");
  assert.equal(await saveProvider(a, "k"), undefined);
  assert.deepEqual(asked, ["https://a.test/levels"]);
  // Out of reach for a moment, so the last ones stay.
  serve("", 503);
  await loadProvider(a);
  assert.deepEqual(of(a, "glm"), ["low", "max"]);
  assert.match(await saveProvider(a, "k"), /key works.*error \(503\)/);
  serve("{}");
  assert.match(await saveProvider(a, "k"), /no reasoning levels at that address/);
});
