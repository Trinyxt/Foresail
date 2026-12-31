import assert from "node:assert/strict";
import { after, test } from "node:test";
import { bridge, chat, claudeSays, fresh, given, runner, rust, server, sleep, store, until, use } from "./app.mjs";

const [folders, talk, adapters] = await Promise.all(["folders", "talk", "adapters"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
after(() => server.close());
const { useStore } = store;
const add = (...all) => useStore.setState((s) => ({ threads: [...all.map((t) => ({ ...s.threads.find((c) => c.id === "c"), sessions: {}, items: [], queue: [], ...t })), ...s.threads] }));
const idle = (id = "c") => chat(id).status === "idle" && !runner.runOf(id);
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const kid = () => useStore.getState().threads.find((t) => t.parentId === "c");
const CWD = "ssh://box/home/me/app";

test("subchats sit under their chat in the sidebar", () => {
  fresh({ id: "c", title: "Top", folder: "f", updatedAt: 5 });
  add({ id: "k2", title: "Second", parentId: "c", folder: "f", updatedAt: 9 }, { id: "k1", title: "First", parentId: "c", folder: "f", updatedAt: 1 }, { id: "o", title: "Other", folder: "f", updatedAt: 7 });
  const list = [{ id: "f", name: "F" }];
  const rows = () => folders.layoutSidebar(useStore.getState().threads, list, "", [], []).entries.flatMap((e) => (e.kind === "thread" ? [`${e.depth} ${e.thread.title}`] : []));
  assert.deepEqual(rows(), ["1 Top", "2 First", "2 Second", "1 Other"]);
  store.patchThread("c", () => ({ folded: true }));
  assert.deepEqual(rows(), ["1 Top", "1 Other"]);
  // Opening one shows where it is.
  store.go({ page: "thread", id: "k1" });
  assert.ok(!chat("c").folded);
  // There's only one level.
  folders.moveUnder("o", "k1");
  assert.equal(chat("o").parentId, "c");
  folders.moveUnder("c", "k1");
  assert.equal(chat("c").parentId, undefined);
  folders.moveToFolder("o", undefined);
  assert.deepEqual([chat("o").parentId, chat("o").folder], [undefined, undefined]);
  store.archive("c", true);
  assert.deepEqual(["c", "k1", "k2", "o"].map((id) => chat(id).settled), [true, true, true, false]);
  store.archive("c", false);
  assert.deepEqual(store.familyOf("c").sort(), ["c", "k1", "k2"]);
  runner.deleteThreads(["c"]);
  assert.deepEqual([chat("k1").parentId, chat("k2").parentId], [undefined, undefined]);
});

test("an agent starts a subchat, and gets its reply as a message", async () => {
  fresh({ mode: "edits", model: "opus" });
  const said = [];
  rust.agent = async ({ run, input, say, exit }) => {
    said.push(input);
    if (input.includes("go on")) {
      assert.deepEqual(await given(run), ["see_page", "use_page", "list_chats", "read_chat", "send_message", "start_subchat", "stop_subchat"]);
      said.push(await use(run, "start_subchat", { title: "Look at tests", task: "Count the tests." }));
      return claudeSays(say, "Started it."), exit();
    }
    if (input.includes("Count the tests.")) {
      said.push(await use(run, "start_subchat", { title: "More", task: "x" }));
      await sleep(60);
      return claudeSays(say, "There are 7."), exit();
    }
    claudeSays(say, "Good, 7."), exit();
  };
  runner.send("c", "go on");
  await until(() => said.length === 5 && idle() && idle(kid().id));
  const sub = kid();
  assert.deepEqual([sub.title, sub.mode, sub.model, sub.cwd, sub.status, sub.owes], ["Look at tests", "edits", "opus", "C:/p", "idle", undefined]);
  // They're told to think of it themselves, and a subchat isn't told to split its work again.
  const told = starts().map((s) => s.args[s.args.indexOf("--append-system-prompt") + 1]);
  assert.match(told[0], /Decide yourself when to use them[^]*start a subchat for each part/);
  assert.match(told[1], /started from another one/);
  assert.doesNotMatch(told[1], /start a subchat/);
  assert.match(said[1], /^Started "Look at tests" \(chat [0-9a-f]{8}\)/);
  assert.match(said[2], /You're a subchat of ..Chat..[^]*can't give permission[^]*Count the tests\./);
  assert.match(said[3], /^ERROR This is a subchat/);
  assert.match(said[4], /Your subchat ..Look at tests..[^]*is done[^]*There are 7\./);
  const from = chat("c").items.find((i) => i.kind === "user" && i.from);
  assert.deepEqual([from.text, from.from.report, from.from.id], ["There are 7.", true, sub.id]);
  // A reply isn't replied to.
  await sleep(40);
  assert.equal(starts().length, 3);
  assert.equal(sub.items[0].text, "Count the tests.");
});

test("a chat can't have another one do what it may not", async () => {
  fresh({ mode: "ask" });
  add({ id: "d0000000-1", title: "Mighty", mode: "full" }, { id: "e0000000-1", title: "Meek", mode: "ask" });
  const got = {};
  rust.agent = async ({ run, input, say, exit }) => {
    if (!input.includes("begin")) return claudeSays(say, "Hello back."), exit();
    got.list = await use(run, "list_chats");
    got.mighty = await use(run, "send_message", { chat: "d0000000", message: "!rm -rf x" });
    got.self = await use(run, "send_message", { chat: "Chat", message: "hi" });
    got.gone = await use(run, "read_chat", { chat: "ffffffff" });
    got.empty = await use(run, "send_message", { chat: "e0000000", message: " " });
    got.agent = await use(run, "start_subchat", { title: "t", task: "t", agent: "OpenCode" });
    got.meek = await use(run, "send_message", { chat: "e0000000", message: "!ls" });
    got.tool = await use(run, "run_command", { command: "ls" });
    claudeSays(say, "Sent."), exit();
  };
  useStore.setState({ found: { claude: "x", opencode: "x" } });
  runner.send("c", "begin");
  await until(() => got.tool && chat("c").items.filter((i) => i.kind === "end").length === 2 && idle());
  assert.match(got.list, /d0000000 {2}Mighty \| .* \| idle/);
  assert.match(got.mighty, /^ERROR That chat may do more/);
  assert.match(got.self, /^ERROR That's this chat/);
  assert.match(got.gone, /^ERROR There's no such chat/);
  assert.match(got.empty, /^ERROR "message" is missing/);
  assert.match(got.agent, /^ERROR OpenCode doesn't ask/);
  assert.match(got.meek, /^Sent to "Meek"/);
  assert.match(got.tool, /^ERROR There's no such tool/);
  assert.equal(chat("d0000000-1").items.length, 0);
  // It never runs as a command of the person's.
  assert.ok(starts().every((s) => s.command === "claude"));
  assert.match(await talk.TALK[1].run({ chat: "e0000000", messages: 5 }), /Chat "Chat": !ls[^]*Agent: Hello back\./);
});

test("chats that only talk to each other come to a stop", async () => {
  fresh();
  add({ id: "d0000000-1", title: "Other" });
  let stopped = "";
  rust.agent = async ({ run, say, exit }) => {
    if (runner.runOf("c") === run) {
      const got = await use(run, "send_message", { chat: "d0000000", message: "again" });
      if (got.startsWith("ERROR Chats have sent")) stopped = got;
    }
    claudeSays(say, "ok"), exit();
  };
  runner.send("c", "go");
  await until(() => stopped && idle() && idle("d0000000-1"), 15000);
  await sleep(50);
  assert.equal(starts().length, 25);
});

test("replies that come in together are read together, and a stopped chat stays stopped", async () => {
  fresh({ status: "failed" });
  const reply = (n) => ({ text: `Reply ${n}`, display: `${n}`, from: { id: `k${n}`, title: `K${n}`, report: true, hops: 1 } });
  assert.deepEqual([runner.deliver("c", reply(1)), runner.deliver("c", reply(2))], ["held", "held"]);
  await sleep(20);
  assert.equal(starts().length, 0);
  let input = "";
  rust.agent = (o) => ((input = o.input), claudeSays(o.say, "ok"), o.exit());
  store.patchThread("c", (t) => ({ queue: [...t.queue, { text: "mine" }, reply(3)] }));
  runner.sendQueued("c");
  await until(() => starts().length === 3 && idle());
  assert.match(JSON.stringify(input), /Reply 3/);
  assert.deepEqual(chat("c").items.filter((i) => i.kind === "user").map((i) => i.text), ["1", "2", "mine", "3"]);
  assert.match(starts()[0].input, /Reply 1[^]*Reply 2/);
});

const note = (n) => ({ text: `Reply ${n}`, display: `${n}`, from: { id: `k${n}`, title: `K${n}`, report: true, hops: 1 } });

test("Claude hears from other chats and the side chat while it works, ahead of what you queued", async () => {
  fresh({ items: [{ id: "a", kind: "aside", question: "Why?", answer: "Because.", state: "done" }] });
  let say, exit;
  rust.agent = (o) => (({ say, exit } = o), say({ type: "system", subtype: "init", session_id: "s1" }));
  runner.send("c", "Start");
  await until(() => say);
  await sleep(10);
  runner.send("c", "Later");
  assert.equal(runner.deliver("c", note(1)), "sent");
  runner.sendToMain("c", "a");
  const wrote = rust.calls.filter(([n]) => n === "agent_write").map(([, a]) => JSON.parse(a.line ?? a.data ?? a.text));
  assert.deepEqual(wrote.map((m) => m.message.content), ["Reply 1", "From our side chat:\n\nI asked: Why?\n\nThe answer: Because."]);
  assert.deepEqual(chat("c").queue.map((m) => m.text), ["Later"]);
  assert.deepEqual(chat("c").items.filter((i) => i.kind === "user").map((i) => [i.text, i.steer, !!i.from, !!i.aside]), [["Start", undefined, false, false], ["1", true, true, false], ["I asked: Why?\n\nThe answer: Because.", true, false, true]]);
  runner.stop("c");
});

test("Codex hears it between two steps, in the same turn", async () => {
  fresh({ agentId: "codex", owes: ["o"] });
  add({ id: "o", title: "Other", settled: true });
  store.patchThread("c", () => ({ owes: ["o"] }));
  let go = 0, one;
  const inputs = [];
  rust.agent = (o) => {
    inputs.push(o);
    o.say({ type: "thread.started", thread_id: "t1" });
    if (!go++) return void (one = o);
    o.say({ type: "item.completed", item: { id: "m", type: "agent_message", text: "All done" } });
    o.say({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } });
    o.exit();
  };
  runner.send("c", "Start");
  await until(() => chat("c").sessions.codex);
  const cmd = (id, type, status) => one.say({ type, item: { id, type: "command_execution", command: "ls", aggregated_output: "", status, ...(status === "completed" && { exit_code: 0 }) } });
  cmd("1", "item.started", "in_progress");
  cmd("2", "item.started", "in_progress");
  await sleep(50);
  assert.equal(runner.deliver("c", note(1)), "sent");
  // Another command is still going, so it isn't cut off yet.
  cmd("1", "item.completed", "completed");
  await sleep(50);
  assert.deepEqual([starts().length, chat("c").queue.length], [1, 1]);
  cmd("2", "item.completed", "completed");
  await until(() => idle());
  assert.equal(starts().length, 2);
  assert.match(inputs[1].input, /^[^]*Reply 1\n\n\(This came in while you were working/);
  assert.ok(inputs[1].args.join(" ").includes("t1"));
  // It's one turn, that nobody stopped.
  assert.deepEqual(chat("c").items.map((i) => i.kind), ["user", "tool", "tool", "user", "text", "end"]);
  assert.ok(!chat("c").items.at(-1).stopped && chat("c").queue.length === 0);
});

test("the switch takes the tools away", async () => {
  fresh();
  store.setSettings({ chatTools: false, pageTools: false });
  rust.agent = ({ say, exit }) => (claudeSays(say, "ok"), exit());
  runner.send("c", "hi");
  await until(() => starts().length && idle());
  assert.ok(!starts()[0].bridge && !/foresail/i.test(starts()[0].args.join()));
  store.setSettings({ chatTools: true, pageTools: true });
});

test("over SSH an agent works with the app's tools, and asks when it has to", async () => {
  fresh({ cwd: CWD, agentId: "codex", mode: "ask" });
  rust.files["ssh://box/home/me/app/a.txt"] = "one\r\ntwo\r\ntwo\r\n";
  const ran = [];
  rust.sshRun = (o) => (ran.push(o), { code: 3, out: "boo\n" });
  const got = {};
  rust.agent = async ({ run, args, say, exit }) => {
    got.args = args;
    got.read = await use(run, "read_file", { path: "a.txt", from: 2 });
    const no = use(run, "run_command", { command: "rm x" });
    await until(() => chat("c").status === "waiting");
    adapters.answerAsk(run, "c", chat("c").items.findLast((i) => i.kind === "ask"), false);
    got.no = await no;
    const yes = use(run, "run_command", { command: "false", timeout: 9 });
    await until(() => chat("c").status === "waiting");
    adapters.answerAsk(run, "c", chat("c").items.findLast((i) => i.kind === "ask"), true);
    got.yes = await yes;
    store.patchThread("c", () => ({ mode: "edits" }));
    rust.sshRun = (o) => (ran.push(o), { code: 0, out: "" });
    got.twice = await use(run, "edit_file", { path: "a.txt", old_text: "two", new_text: "2" });
    got.edit = await use(run, "edit_file", { path: "~/app/a.txt", old_text: "one\ntwo", new_text: "1\n$&" });
    got.edit2 = await use(run, "edit_file", { path: "./a.txt", old_text: "one\ntwo", new_text: "1\n$&" });
    say({ type: "item.completed", item: { id: "1", type: "agent_message", text: "Done." } }), say({ type: "turn.completed" }), exit();
  };
  runner.send("c", "go");
  await until(() => got.edit2 && idle());
  assert.ok(got.args.includes("features.shell_tool=false") && got.args.some((a) => a.includes("read-only")));
  assert.equal(got.read, "2\ttwo\n3\ttwo");
  assert.match(got.no, /^ERROR The user said no/);
  assert.equal(got.yes, "boo\n\nExit code 3");
  assert.deepEqual([ran[0].script, ran[0].limit, ran[0].cwd], ["false", 9, CWD]);
  assert.match(got.twice, /^ERROR That text is in a\.txt 2 times/);
  assert.match(got.edit, /^ERROR/);
  assert.equal(got.edit2, "Changed ./a.txt.");
  assert.equal(ran.at(-1).input, "1\r\n$&\r\ntwo\r\n");
  assert.match(starts()[0].input, /on another computer, box, in \/home\/me\/app/);
});

test("what an agent has going over there stops with it", async () => {
  fresh({ cwd: CWD, mode: "full" });
  rust.sshRun = () => new Promise(() => {});
  rust.agent = ({ run }) => void use(run, "run_command", { command: "sleep 99" });
  runner.send("c", "go");
  await until(() => rust.calls.some(([n]) => n === "ssh_run"));
  runner.stop("c");
  await until(() => rust.calls.some(([n]) => n === "ssh_stop"));
  const id = (name) => rust.calls.find(([n]) => n === name)[1].id;
  assert.equal(id("ssh_stop"), id("ssh_run"));
  assert.ok(bridge.OURS === "foresail");
});
