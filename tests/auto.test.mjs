import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, store, until } from "./app.mjs";

after(() => server.close());
const auto = await server.ssrLoadModule("/src/lib/auto.ts");
const filling = await server.ssrLoadModule("/src/lib/filling.ts");

const CLAUDE = { models: [{ id: "", name: "Default" }, { id: "opus", name: "Opus" }, { id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }, { id: "claude-opus-4-1", name: "Old Opus", older: true }] };
const CODEX = { models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna", "gpt-5.5-sol"].map((id) => ({ id, name: id })) };
const agent = (id) => store.useStore.getState().agents.find((a) => a.id === id);
const done = () => until(() => chat("c").status === "idle");
const flag = (o, name) => o.args[o.args.indexOf(name) + 1];

/** A chat on Automatic. `answer` is what the cheap model says about the work. */
function start(answer, thread = {}) {
  fresh({ auto: true, ...thread });
  store.setSettings({ autoModels: {} });
  store.useStore.setState({ catalogs: { claude: CLAUDE, codex: CODEX } });
  const used = [];
  rust.agent = ({ args, say, exit, input }) => {
    if (args.includes("--system-prompt")) {
      used.push(["sort", flag({ args }, "--model"), input]);
      say(JSON.stringify({ type: "result", result: answer, usage: { input_tokens: 1000, output_tokens: 4 } }));
      return exit();
    }
    used.push(["work", flag({ args }, "--model")]);
    claudeSays(say, "Done");
    exit();
  };
  return used;
}

test("each kind of work has a model", () => {
  start("easy");
  assert.deepEqual(auto.WORK.map((w) => auto.modelFor(agent("claude"), w.id)), ["haiku", "sonnet", "opus"]);
  assert.deepEqual(auto.WORK.map((w) => auto.modelFor(agent("codex"), w.id)), ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra"]);
  store.setSettings({ autoModels: { claude: { easy: "sonnet", hard: "gone" } } });
  assert.deepEqual(auto.WORK.map((w) => auto.modelFor(agent("claude"), w.id)), ["sonnet", "sonnet", "opus"]);
  store.useStore.setState({ catalogs: {} });
  store.useStore.setState({ catalogs: { claude: { models: [{ id: "one", name: "One" }] } } });
  assert.equal(auto.canAuto(agent("claude")), false);
});

test("small work goes to the cheap model, and it's only asked once", async () => {
  const used = start("Easy.");
  runner.send("c", "Rename the button");
  await done();
  runner.send("c", "And the other one");
  await done();
  assert.deepEqual(used.map((u) => u.slice(0, 2)), [["sort", "haiku"], ["work", "haiku"], ["work", "haiku"]]);
  assert.match(used[0][2], /Rename the button/);
  // Asking counts too.
  assert.ok(chat("c").used.claude.fresh >= 1000);
});

test("hard work goes to the strong one, and no answer means the middle one", async () => {
  let used = start("hard");
  runner.send("c", "Find the leak");
  await done();
  assert.equal(used[1][1], "opus");
  used = start("I can't say");
  runner.send("c", "Hm");
  await done();
  assert.equal(used[1][1], "sonnet");
});

test("a chat with a model of its own isn't sorted", async () => {
  const used = start("easy", { auto: undefined, model: "opus" });
  runner.send("c", "Hello");
  await done();
  assert.deepEqual(used, [["work", "opus"]]);
});

test("a chat that's stuck moves up, and says so", () => {
  start("easy", { model: "haiku", work: "easy" });
  auto.stepUp("c", "the checks still fail");
  assert.deepEqual([chat("c").model, chat("c").work], ["sonnet", "medium"]);
  assert.equal(chat("c").items.at(-1).text, "Moved up to Sonnet, because the checks still fail.");
  auto.stepUp("c", "x");
  auto.stepUp("c", "x");
  assert.equal(chat("c").model, "opus");
});

test("what fills a chat is worked out from what's in it", () => {
  const items = [
    { id: "0", kind: "user", text: "x".repeat(40_000) },
    { id: "1", kind: "text", agentId: "claude", text: "Summed up", summary: true },
    { id: "2", kind: "tool", label: "Run", detail: "npm test", output: "x".repeat(38_000), state: "done" },
    { id: "3", kind: "tool", label: "Read", detail: "a.ts", output: "x".repeat(3800), state: "done" },
  ];
  const { parts, biggest, exact } = filling.estimate(items, 40_000);
  assert.equal(exact, false);
  assert.deepEqual(parts.map((p) => p.name), ["Instructions and tools it starts with", "What commands printed", "Files it read"]);
  assert.deepEqual(biggest.map((b) => b.id), ["2"]);
  // Never more than what the agent really reads.
  assert.ok(filling.estimate(items, 5000).parts.reduce((a, p) => a + p.tokens, 0) <= 5001);
});

test("Claude's own count is put in plain words", () => {
  const { parts, exact } = filling.readUsage({
    categories: [{ id: "system_prompt", name: "System prompt", tokens: 3000 }, { id: "system_tools", name: "System tools", tokens: 29_000 }, { id: "skills", name: "Skills", tokens: 9000 }, { id: "messages", name: "Messages", tokens: 5000 }, { id: "free", name: "Free space", tokens: 900_000, kind: "free" }],
    mcpTools: [{ name: "a", serverName: "maps", tokens: 4000, isLoaded: true }, { name: "b", serverName: "later", tokens: 90_000, isLoaded: false }],
    memoryFiles: [{ tokens: 700 }],
    messageBreakdown: { userMessageTokens: 200, assistantMessageTokens: 800, toolCallsByType: [{ name: "Bash", callTokens: 100, resultTokens: 2900 }] },
  }, []);
  assert.equal(exact, true);
  assert.deepEqual(parts.map((p) => [p.name, p.tokens]), [["Claude Code itself", 32_000], ["Skills", 9000], ["Connected tools", 4000], ["What commands printed", 3000], ["Reminders and files", 1000], ["Its replies", 800], ["CLAUDE.md and memory", 700], ["Your messages", 200]]);
  assert.match(parts[2].tip, /maps/);
});
