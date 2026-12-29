import assert from "node:assert/strict";
import { after, test } from "node:test";
import { answers, chat, claudeSays, commands, fresh, runner, rust, server, store, until } from "./app.mjs";

const second = await server.ssrLoadModule("/src/lib/second.ts");
after(() => server.close());
const { useStore } = store;
const FOUND = { claude: "x", codex: "x", agy: "x" };
const reviews = () => chat("c").items.filter((i) => i.kind === "review");
const starts = () => rust.calls.filter(([n]) => n === "agent_start").map(([, o]) => o);
const idle = () => chat("c").status === "idle" && !runner.runOf("c");
const did = (n, before, after, text = "Make a tide table") => [{ id: `u${n}`, kind: "user", text, saves: [{ root: "C:/p", before, after }] }, { id: `t${n}`, kind: "text", text: "SECRET REASONING", agentId: "claude" }, { id: `e${n}`, kind: "end", seconds: 1 }];
const codex = (text, code = 0) => ({ say, exit }) => (say({ type: "item.completed", item: { type: "agent_message", text } }), say({ type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 7 } }), exit(code));
function ready(thread = {}) {
  fresh({ items: did(1, "0", "1"), ...thread });
  store.setSettings({ reviewer: undefined });
  useStore.setState({ found: FOUND });
  rust.snapshots = [{}, { "tides.js": "1" }, { "tides.js": "2" }];
  rust.lines = "+const tide = 1;";
}

test("another company's model looks at the changes, and at nothing else", async () => {
  ready();
  assert.equal(second.whoToAsk(chat("c")).agentId, "codex");
  assert.equal(second.whoToAsk({ agentId: "codex", model: "" }).agentId, "claude");
  rust.agent = codex("tides.js:1 is wrong. Use 2.\n\n[verdict: problems]");
  await second.secondOpinion("c");
  const [r] = reviews();
  assert.deepEqual([r.state, r.verdict, r.text, r.tokens], ["done", "problems", "tides.js:1 is wrong. Use 2.", { fresh: 60, reused: 40, written: 7 }]);
  const [run] = starts();
  assert.ok(run.args.includes("sandbox_mode=read-only") && run.args.includes("--ephemeral"));
  assert.match(run.input, /Make a tide table[^]*- tides\.js[^]*\+const tide = 1;/);
  assert.doesNotMatch(run.input, /SECRET REASONING/);
  // It counts towards the chat, whose own agent hasn't heard a thing.
  assert.deepEqual(chat("c").used.codex, { fresh: 60, reused: 40, written: 7 });
  assert.equal(chat("c").status, "idle");
  assert.deepEqual(rust.alerts, ["Codex found problems"]);

  let heard;
  rust.agent = ({ input, say, exit }) => ((heard = input), claudeSays(say, "Fixed."), exit());
  second.sendReview("c", r);
  await until(() => heard && idle());
  assert.match(heard, /second opinion[^]*tides\.js:1 is wrong/);
  assert.equal(reviews()[0].sent, true);
});

test("Claude only gets to read, and only sees what's new since the last time", async () => {
  ready({ agentId: "codex", items: [...did(1, "0", "1"), { id: "r", kind: "review", agentId: "claude", model: "Claude", state: "done", text: "Line 1 is off.", verdict: "problems", startedAt: 0, sent: true }, ...did(2, "1", "2")] });
  const said = { type: "result", result: "All good.\n[verdict: pass]", usage: { input_tokens: 5, output_tokens: 2 } };
  rust.agent = ({ say, exit }) => (say(said), exit());
  await second.secondOpinion("c", { agentId: "claude", model: "opus" });
  const [run] = starts();
  assert.equal(run.args[run.args.indexOf("--tools") + 1], "Read,Grep,Glob");
  assert.equal(run.args.at(-3), "opus");
  assert.match(run.input, /Line 1 is off\./);
  assert.deepEqual(rust.calls.find(([n]) => n === "lines_changed")[1].turn, { root: "C:/p", before: "1", after: "2" });
  assert.equal(reviews()[1].verdict, "pass");
  // With nothing new, it's about all of it again.
  rust.calls = [];
  await second.secondOpinion("c");
  assert.deepEqual(rust.calls.find(([n]) => n === "lines_changed")[1].turn, { root: "C:/p", before: "0", after: "2" });
});

test("it can be stopped, and says when it didn't work", async () => {
  ready();
  rust.agent = () => {};
  const going = second.secondOpinion("c");
  await until(() => rust.alive.size === 1);
  assert.equal(second.canReview(chat("c")), false);
  runner.stopReview("c", reviews()[0].id);
  await going;
  assert.deepEqual([reviews()[0].state, rust.alive.size], ["stopped", 0]);

  rust.agent = ({ say, exit }) => (say({ type: "turn.failed", error: { message: "Not signed in." } }), exit(1));
  await second.secondOpinion("c");
  assert.deepEqual([reviews()[1].state, reviews()[1].text], ["failed", "Not signed in."]);

  rust.agent = () => {};
  const last = second.secondOpinion("c");
  await until(() => rust.alive.size === 1);
  runner.deleteThreads(["c"]);
  await last;
  assert.equal(rust.alive.size, 0);
});

test("there has to be something to look at, and too much of it is read from the files", async () => {
  ready({ items: did(1, "1", "1") });
  assert.equal(second.canReview(chat("c")), false);
  commands.commandsFor(useStore.getState().agents[0], "C:/p", chat("c")).find((c) => c.name === "second-opinion").run();
  assert.match(chat("c").items.at(-1).text, /nothing to look at yet/);
  ready();
  rust.lines = null;
  rust.agent = codex("Fine.\n[verdict: pass]");
  await second.secondOpinion("c");
  assert.match(starts()[0].input, /too much to show here/);

  // On another computer it can't open them, so it isn't sent off with nothing.
  ready({ cwd: "ssh://box/app", items: [{ id: "x", kind: "tool", label: "Edit", detail: "a.js", state: "done" }, { id: "e", kind: "end", seconds: 1 }] });
  answers.git_changes = () => [{ path: "a.js", added: false, patch: "+x".repeat(60_000) }];
  await second.secondOpinion("c");
  delete answers.git_changes;
  assert.equal(starts().length, 0);
  assert.match(reviews()[0].text, /^Too much has changed/);
});
