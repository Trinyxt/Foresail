import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, store, until } from "./app.mjs";

const { busyWith } = await server.ssrLoadModule("/src/lib/doing.ts");
after(() => server.close());
const MIN = 60_000;
/** What it says this much later. */
const says = (ms) => busyWith(chat("c"), Date.now() + ms);

test("says what Claude is writing, then what it's running", async () => {
  fresh();
  let say, exit;
  rust.agent = (o) => ({ say, exit } = o);
  const event = (e) => say({ type: "stream_event", event: e });
  runner.send("c", "go");
  await until(() => say);
  assert.equal(says(9000).what, "Working");
  event({ type: "content_block_start", content_block: { type: "tool_use", name: "Bash" } });
  await until(() => says(9000).what === "Writing a command");
  // Quick steps don't flicker by.
  assert.equal(says(500).what, "Working");
  event({ type: "content_block_stop" });
  say({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "sleep 9" } }] } });
  await until(() => says(9000).what === "Running a command");
  assert.ok(says(9000).since <= Date.now());
  // Nothing coming in is said, with when it ends.
  assert.equal(says(MIN).quiet, undefined);
  assert.ok(says(6 * MIN).quiet >= 5 * MIN);
  assert.equal(says(6 * MIN).stopsAt, 30 * MIN);
  store.setSettings({ quietLimit: 0 });
  assert.equal(says(6 * MIN).stopsAt, undefined);
  store.setSettings({ quietLimit: 30 });
  say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } });
  await until(() => says(9000).what === "Working");
  event({ type: "content_block_start", content_block: { type: "tool_use", name: "Write" } });
  await until(() => says(9000).what === "Writing to a file");
  // What a stopped agent was writing isn't said of the next one.
  runner.stop("c");
  say = undefined;
  runner.send("c", "again");
  await until(() => say);
  assert.equal(says(9000).what, "Working");
  say({ type: "assistant", message: { content: [1, 2].map((n) => ({ type: "tool_use", id: `h${n}`, name: "Task", input: { description: "x" } })) } });
  await until(() => says(9000).what === "Waiting for 2 subagents");
  exit();
});

test("a stopped chat carries on with one click, and it can be undone", async () => {
  fresh();
  let on;
  rust.agent = (o) => void (on = o);
  runner.send("c", "go");
  await until(() => on);
  assert.ok(!runner.canContinue(chat("c")));
  runner.stop("c");
  await until(() => runner.canContinue(chat("c")));
  on = undefined;
  runner.continueTurn("c");
  runner.continueTurn("c");
  await until(() => on);
  assert.match(on.input, /Carry on from where you were stopped/);
  rust.files["a.ts"] = "new";
  claudeSays(on.say, "Done.");
  on.exit();
  await until(() => chat("c").status === "idle" && chat("c").items.at(-1).kind === "end");
  const said = chat("c").items.filter((i) => i.kind === "user");
  assert.deepEqual(said.map((i) => i.text), ["go", "Continue"]);
  await until(() => chat("c").items.find((i) => i.id === said[1].id).saves?.length);
  assert.ok(!runner.canContinue(chat("c")));
  // Not over the top of something that's waiting.
  assert.ok(!runner.canContinue({ status: "idle", queue: [{ text: "x" }], items: [{ kind: "end", stopped: true }] }));
});

test("knows since when Codex runs a command", async () => {
  fresh({ agentId: "codex" });
  let say, exit;
  rust.agent = (o) => ({ say, exit } = o);
  runner.send("c", "go");
  await until(() => say);
  const item = (type, status) => say({ type, item: { id: "1", type: "command_execution", command: "ls", status } });
  item("item.started", "in_progress");
  await until(() => says(9000).what === "Running a command");
  const { since } = says(9000);
  item("item.updated", "in_progress");
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(says(9000).since, since);
  item("item.completed", "completed");
  await until(() => says(9000).what === "Working");
  exit();
});

test("says how often it's trying again and why, until it works", async () => {
  fresh();
  let o;
  rust.agent = (it) => (o = it);
  runner.send("c", "go");
  await until(() => o);
  const now = () => busyWith(chat("c"));
  const { name } = store.useStore.getState().agents.find((a) => a.id === "claude");
  const retry = (attempt, status) => o.say({ type: "system", subtype: "api_retry", attempt, max_retries: 10, retry_delay_ms: 8000, error_status: status });
  // Its own account, which only the agent hears from.
  retry(1, 529);
  await until(() => now().trouble);
  assert.deepEqual([now().what, now().trouble.why, now().trouble.said], ["Retrying, 1 of 10", `${name} is overloaded (529)`, undefined]);
  assert.ok(now().trouble.next > Date.now() + 5000);
  o.say({ type: "stream_event", event: { type: "message_start", message: { id: "m" } } });
  await until(() => !now().trouble);
  // Someone's own service, which is also heard here.
  o.answers(1, 429, "Slow down");
  retry(1, 429);
  o.answers(2, 0);
  retry(2, null);
  await until(() => now().what === "Retrying, 2 of 10");
  assert.deepEqual([now().trouble.why, now().trouble.said], [`${name} can't be reached`, undefined]);
  o.answers(3, 503, "Full");
  retry(3, 503);
  await until(() => now().what === "Retrying, 3 of 10");
  assert.equal(now().trouble.said, "Full");
  runner.stop("c");
  await until(() => chat("c").status === "idle");
  assert.equal(chat("c").items.at(-1).failing, `${name} is overloaded (503)`);
  o = undefined;
  runner.send("c", "again");
  await until(() => o);
  assert.equal(now().trouble, undefined);
  o.exit();
  await until(() => chat("c").status !== "working");
  assert.equal(chat("c").items.at(-1).failing, undefined);
});

test("a turn that ends with nothing in it says so", async () => {
  fresh();
  rust.agent = ({ say, exit }) => {
    say({ type: "system", subtype: "init", session_id: "s1" });
    say({ type: "result", subtype: "success", result: "", usage: {} });
    exit();
  };
  runner.send("c", "hi");
  await until(() => chat("c").status === "failed");
  assert.match(chat("c").items.find((i) => i.kind === "error").text, /sent back an empty reply/);
});

test("Codex says nothing about it, so what came past is counted", async () => {
  fresh({ agentId: "codex" });
  let o;
  rust.agent = (it) => (o = it);
  runner.send("c", "go");
  await until(() => o);
  const now = () => busyWith(chat("c"));
  o.answers(2, 502);
  assert.equal(now().what, "Retrying, 2");
  assert.match(now().trouble.why, /has a problem \(502\)$/);
  o.answers(0, 200);
  assert.equal(now().trouble, undefined);
  o.exit();
});
