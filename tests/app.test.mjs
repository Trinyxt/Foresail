import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

after(() => server.close());
const idle = () => !["working", "waiting"].includes(chat("c").status);
const kinds = (kind) => chat("c").items.filter((i) => i.kind === kind);
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const flag = (o, name) => o.args[o.args.indexOf(name) + 1];

test("reads a Claude turn", async () => {
  fresh();
  rust.agent = ({ say, exit }) => {
    say({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Edit", input: { file_path: "C:/p/a.ts" } }] } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "done" }] } });
    say("not json");
    claudeSays(say, "All set.");
    exit();
  };
  runner.send("c", "go");
  await until(idle);
  assert.equal(chat("c").status, "idle");
  assert.deepEqual([kinds("tool")[0].label, kinds("tool")[0].detail, kinds("tool")[0].state], ["Edit", "a.ts", "done"]);
  assert.equal(kinds("text")[0].text, "All set.");
  assert.equal(chat("c").sessions.claude, "s1");
  assert.deepEqual(kinds("end")[0].tokens, { fresh: 10, reused: 5, written: 3 });
  assert.match(rust.alerts[0], /^Finished/);
});

test("reads a Codex turn", async () => {
  fresh({ agentId: "codex" });
  rust.agent = ({ say, exit }) => {
    say({ type: "thread.started", thread_id: "x1" });
    say({ type: "item.completed", item: { id: "0", type: "command_execution", command: "npm test", exit_code: 1, aggregated_output: "no", status: "completed" } });
    say({ type: "item.completed", item: { id: "1", type: "agent_message", text: "Tests fail." } });
    say({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } });
    exit();
  };
  runner.send("c", "go");
  await until(idle);
  assert.deepEqual([kinds("tool")[0].state, kinds("text")[0].text, chat("c").sessions.codex], ["failed", "Tests fail.", "x1"]);
  assert.deepEqual(kinds("end")[0].tokens, { fresh: 6, reused: 4, written: 2 });
});

test("says why an agent died", async () => {
  fresh();
  rust.agent = ({ exit }) => exit(3);
  runner.send("c", "go");
  await until(idle);
  assert.equal(chat("c").status, "failed");
  assert.match(kinds("error")[0].text, /exit code 3/);
});

test("stops an agent that was only just starting", async () => {
  fresh();
  let go;
  rust.starting = () => new Promise((r) => (go = r));
  runner.send("c", "go");
  await until(() => go);
  runner.stop("c");
  assert.equal(chat("c").status, "idle");
  go();
  await sleep(50);
  assert.equal(rust.alive.size, 0, "it kept running");
});

test("stops a command that was only just starting", async () => {
  fresh();
  let go;
  rust.starting = () => new Promise((r) => (go = r));
  runner.send("c", "!npm run dev");
  await until(() => go);
  runner.stopShell("c", kinds("shell")[0].id);
  go();
  await sleep(50);
  assert.equal(rust.alive.size, 0, "it kept running");
});

test("sends queued messages in order, and keeps them when stopped", async () => {
  fresh();
  rust.agent = ({ say, exit }) => (claudeSays(say, "ok"), exit());
  runner.send("c", "one");
  runner.send("c", "two");
  runner.send("c", "three");
  await until(() => idle() && kinds("end").length === 3);
  assert.deepEqual(kinds("user").map((i) => i.text), ["one", "two", "three"]);

  rust.agent = () => {};
  runner.send("c", "four");
  runner.send("c", "five");
  await until(() => rust.alive.size);
  runner.stop("c");
  assert.deepEqual(chat("c").queue.map((q) => q.text), ["five"]);
  rust.agent = ({ say, exit }) => (claudeSays(say, "ok"), exit());
  runner.sendQueued("c");
  await until(() => idle() && kinds("end").length === 5);
  assert.deepEqual([kinds("user").at(-1).text, chat("c").queue.length], ["five", 0]);
});

/** Plays a team. `check` gives each verdict in turn, and may change files. */
function crew(check) {
  let checks = 0;
  const heard = [];
  rust.agent = ({ say, exit, input }) => {
    const text = JSON.parse(input).message.content;
    heard.push(text);
    const end = (words) => (claudeSays(say, words), exit());
    if (/You are the checker/.test(text)) return end(check(checks++));
    if (/You are the planner/.test(text)) return end("The plan.");
    rust.files["by-command.ts"] = String(heard.length);
    end("Coded.");
  };
  return heard;
}

test("a team that ends well", async () => {
  fresh({ team: true });
  rust.files = { "mine.ts": "1" };
  const heard = crew(() => "Fine.\n[verdict: pass]");
  runner.send("c", "go");
  await until(idle);
  assert.equal(chat("c").status, "idle");
  assert.deepEqual(kinds("step").map((s) => [s.role, s.verdict]), [["plan", undefined], ["code", undefined], ["check", "pass"]]);
  assert.match(heard[2], /Files that changed:\n- by-command\.ts\n/, "the checker isn't told about files changed with commands");
  assert.equal(kinds("step")[2].changed, undefined);
  // Only the coder gets to use the tools that change files.
  const blocked = starts().map((o) => (o.args.includes("--disallowedTools") ? o.args.slice(o.args.indexOf("--disallowedTools")).includes("Write") : false));
  assert.deepEqual(blocked, [true, false, true]);
  assert.equal(flag(starts()[0], "--permission-mode"), "plan");
});

test("a team whose checker still finds problems hasn't finished", async () => {
  fresh({ team: true });
  crew(() => "Broken.\n[verdict: problems]");
  runner.send("c", "go");
  await until(idle);
  assert.equal(kinds("step").length, 5);
  assert.equal(chat("c").status, "failed");
  assert.match(kinds("error").at(-1).text, /still found problems/);
  assert.match(rust.alerts.at(-1), /^Failed: .*problems/);
});

test("a team that gets it right after a fix", async () => {
  fresh({ team: true });
  crew((n) => (n ? "[verdict: pass]" : "Broken.\n[verdict: problems]"));
  runner.send("c", "go");
  await until(idle);
  assert.equal(chat("c").status, "idle");
  assert.deepEqual(kinds("step").map((s) => s.verdict).filter(Boolean), ["problems", "pass"]);
});

for (const words of ["I couldn't run it.\n[verdict: unclear]", "Looks nice."])
  test(`a checker that can't tell: ${words.split("\n").at(-1)}`, async () => {
    fresh({ team: true });
    crew(() => words);
    runner.send("c", "go");
    await until(idle);
    assert.equal(kinds("step").at(-1).verdict, "unclear");
    assert.doesNotMatch(kinds("text").at(-1).text, /verdict/);
    assert.match(rust.alerts.at(-1), /checker couldn't tell/);
  });

test("shows what the checker changed itself", async () => {
  fresh({ team: true });
  crew(() => ((rust.files["sneaky.ts"] = "x"), "[verdict: pass]"));
  runner.send("c", "go");
  await until(idle);
  const step = kinds("step").at(-1);
  assert.deepEqual(step.changed, ["sneaky.ts"]);
  const { canUndo, savesFrom } = await server.ssrLoadModule("/src/lib/undo.ts");
  assert.ok(canUndo(chat("c"), step.id));
  assert.equal(savesFrom(chat("c").items, step.id).length, 1);
  // Its part is already in the message's own.
  assert.equal(savesFrom(chat("c").items, kinds("user")[0].id).length, 1);
});

/** Puts agy in some of the jobs, and has it reply with `say(words, args)`. */
function agyTeam(jobs, reply) {
  const { settings } = store.useStore.getState();
  store.useStore.setState({ settings: { ...settings, team: { ...settings.team, ...Object.fromEntries(jobs.map((j) => [j, { agentId: "gemini", model: "gemini-3-pro", effort: "" }])) } } });
  const others = rust.agent;
  rust.agent = (o) => {
    if (o.command !== "agy") return others(o);
    const { text, code = 0 } = reply(o.args.at(-1), o.args);
    if (text) text.split("\n").forEach((l) => o.say(l));
    o.exit(code);
  };
}

test("agy does every job in a team", async () => {
  fresh({ team: true, agentId: "gemini", mode: "edits" });
  let checks = 0;
  const heard = [];
  agyTeam(["plan", "code", "check"], (words, args) => {
    heard.push([words, args]);
    if (/^You are the checker/.test(words)) return { text: checks++ ? "Good.\n[verdict: pass]" : "Bad line 3.\n[verdict: problems]" };
    return { text: /planner in a team/.test(words) ? "The plan." : ((rust.files["a.ts"] = String(heard.length)), "Coded.") };
  });
  runner.send("c", "do it");
  await until(idle);
  assert.equal(chat("c").status, "idle");
  assert.deepEqual(kinds("step").map((s) => [s.role, s.verdict]), [["plan", undefined], ["code", undefined], ["check", "problems"], ["code", undefined], ["check", "pass"]]);
  assert.deepEqual(kinds("text").map((i) => i.text.trim()), ["The plan.", "Coded.", "Bad line 3.", "Coded.", "Good."]);
  // It remembers nothing between steps, so each one gets everything.
  assert.match(heard[1][0], /do it[^]*The plan\./);
  assert.match(heard[3][0], /do it[^]*The plan\.[^]*Bad line 3/);
  assert.match(heard[2][0], /- a\.ts/);
  assert.deepEqual(heard.map(([, a]) => a.includes("accept-edits")), [false, true, false, true, false]);
  assert.ok(heard.every(([, a]) => a.includes("gemini-3-pro")));
});

test("agy codes for a Claude planner", async () => {
  fresh({ team: true });
  crew(() => "[verdict: pass]");
  agyTeam(["code"], () => ({ text: "Coded." }));
  runner.send("c", "do it");
  await until(idle);
  assert.deepEqual([chat("c").status, kinds("step").length], ["idle", 3]);
});

for (const [what, answer] of [["fails", { text: "half", code: 1 }], ["says nothing", {}]])
  test(`a team stops when agy ${what}`, async () => {
    fresh({ team: true });
    crew(() => "[verdict: pass]");
    agyTeam(["code"], () => answer);
    runner.send("c", "do it");
    await until(idle);
    assert.deepEqual([chat("c").status, kinds("step").length], ["failed", 2]);
  });

test("a team still works without snapshots", async () => {
  fresh({ team: true });
  const heard = crew(() => "[verdict: pass]");
  rust.snapshots.push = () => { throw new Error("too big"); };
  runner.send("c", "go");
  await until(idle);
  assert.equal(chat("c").status, "idle");
  assert.match(heard[2], /You are the checker/);
});

test("checks for updates as soon as the app opens", async () => {
  fresh();
  const { keepUpdated } = await server.ssrLoadModule("/src/lib/updates.ts");
  keepUpdated();
  assert.deepEqual(rust.calls.map(([name]) => name), ["update_check"]);
});

test("stops an agent that's gone quiet, but not one waiting for you or asleep", async () => {
  const minute = 60_000;
  fresh();
  let say;
  rust.agent = (o) => (say = o.say);
  runner.send("c", "go");
  await until(() => say);
  let now = Date.now();
  // Every half minute, as in the app.
  const pass = (minutes) => { for (const end = now + minutes * minute; now < end; ) runner.stopQuiet((now += 30_000)); };
  runner.stopQuiet(now);
  pass(29);
  assert.equal(chat("c").status, "working");
  runner.stopQuiet((now += 300 * minute));
  pass(29);
  assert.equal(chat("c").status, "working", "the computer only slept");
  say({ type: "control_request", request_id: "q", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
  await until(() => chat("c").status === "waiting");
  pass(90);
  assert.equal(chat("c").status, "waiting");
  store.patchThread("c", () => ({ status: "working" }));
  pass(31);
  assert.equal(chat("c").status, "failed");
  assert.match(kinds("error")[0].text, /30 minutes/);
  await until(() => /^Failed: It was stopped/.test(rust.alerts.at(-1)));
  assert.equal(rust.alive.size, 0);
});

test("finds words in messages", async () => {
  const { searchMessages } = await server.ssrLoadModule("/src/lib/search.ts");
  const said = (id, kind, text) => ({ id, kind, text });
  const chats = [
    { id: "a", items: [said("1", "user", "Fix the   Login page"), said("2", "text", "x".repeat(100) + " the login (page) works"), said("3", "tool", "login")] },
    { id: "b", items: [1, 2, 3, 4, 5].map((n) => said(String(n), "text", `login ${n}`)) },
  ];
  const ids = (q) => searchMessages(chats, q).map((h) => h.threadId + h.itemId);
  assert.deepEqual(ids("LOGIN"), ["a2", "a1", "b5", "b4", "b3"]);
  assert.deepEqual(ids("page fix"), ["a1"]);
  assert.deepEqual(ids("(page)"), ["a2"]);
  assert.deepEqual([ids("l"), ids("  "), ids("nowhere")], [[], [], []]);
  const [hit] = searchMessages(chats, "login");
  assert.equal(hit.text[1], "login");
  assert.match(hit.text[0], /^…x+ the $/);
});

test("keeps one version, apart from what undoing a message covers", async () => {
  const { keepVersion, versionsOf } = await server.ssrLoadModule("/src/lib/versions.ts");
  const { applyUndo, canUndo, savesFrom } = await server.ssrLoadModule("/src/lib/undo.ts");
  const save = { root: "C:/copy", before: "0", after: "1" };
  fresh({ cwd: "C:/copy", branch: "foresail/x", group: "g", items: [{ id: "u", kind: "user", text: "go", saves: [save] }] });
  const [one] = store.useStore.getState().threads;
  const projects = [{ id: "p", name: "harbor", path: "C:/p" }];
  store.useStore.setState({ projects, threads: [one, { ...one, id: "d", cwd: "C:/copy2" }, { ...one, id: "e", cwd: "C:/p", branch: "main" }] });
  assert.deepEqual(versionsOf("c", store.useStore.getState().threads, projects).map((t) => t.id), ["c", "d"]);

  rust.kept = { files: [], already: false, conflicts: ["a.ts"] };
  await assert.rejects(keepVersion("c", ["d"]), /Nothing was changed.*a\.ts/);
  assert.equal(chat("d").settled, false);

  rust.kept = { files: ["a.ts"], already: false, conflicts: [] };
  await keepVersion("c", ["d"]);
  const [kept] = kinds("kept");
  assert.deepEqual([kept.files, kept.project, chat("d").settled], [["a.ts"], "harbor", true]);
  assert.ok(canUndo(chat("c"), kept.id));
  assert.equal(savesFrom(chat("c").items, kept.id)[0].root, "C:/p");
  rust.undone = { turns: kept.saves, done: ["a.ts"], failed: [] };
  await applyUndo("c", kept.id, []);
  assert.equal(kinds("undo")[0].apart, true);
  assert.deepEqual(savesFrom(chat("c").items, "u"), [save], "undoing the message would reach into the project");
});

test("deletes many chats at once", async () => {
  fresh();
  const picture = (path) => [{ id: path, kind: "user", text: "x", files: [{ name: path, path, image: true }] }];
  const [one] = store.useStore.getState().threads;
  store.useStore.setState({
    view: { page: "thread", id: "b" },
    selecting: ["a", "b", "c"],
    threads: [{ ...one, id: "a", items: picture("own.png") }, { ...one, id: "b", group: "g", items: picture("shared.png") }, one, { ...one, id: "d", group: "g", items: picture("shared.png") }, { ...one, id: "e" }],
  });
  runner.send("c", "go");
  runner.send("c", "next");
  await until(() => rust.alive.size);
  runner.deleteThreads(["a", "b", "c", "missing"]);
  await sleep(50);
  const now = store.useStore.getState();
  assert.deepEqual([now.threads.map((t) => t.id), now.selecting, now.view.id], [["d", "e"], null, "d"]);
  assert.deepEqual([rust.alive.size, starts().length], [0, 1], "the one at work has to stop, and not go on with its queue");
  assert.deepEqual(rust.calls.filter(([n]) => /upload/.test(n)).map(([, a]) => a.paths), [["own.png"]]);
});

test("choosing chats with Ctrl and Shift", async () => {
  fresh();
  const { clickChat, stopSelecting, toggleAll } = await server.ssrLoadModule("/src/lib/select.ts");
  const order = () => ["1", "2", "3", "4", "5"];
  const click = (id, keys = {}) => (clickChat(id, { ctrlKey: false, metaKey: false, shiftKey: false, ...keys }, order), store.useStore.getState().selecting);
  assert.equal(click("1"), null);
  assert.equal(store.useStore.getState().view.id, "1");
  assert.deepEqual(click("2", { ctrlKey: true }), ["2"]);
  assert.deepEqual(click("4", { shiftKey: true }), ["2", "3", "4"]);
  assert.deepEqual(click("3"), ["2", "4"]);
  assert.deepEqual(click("1", { shiftKey: true }), ["2", "4", "1", "3"]);
  assert.equal(store.useStore.getState().view.id, "1", "choosing doesn't open chats");
  toggleAll(order());
  assert.equal(store.useStore.getState().selecting.length, 5);
  toggleAll(order());
  assert.deepEqual(store.useStore.getState().selecting, []);
  stopSelecting();
  assert.deepEqual(click("3", { shiftKey: true }), ["1", "2", "3"], "from the open chat");
  stopSelecting();
});

test("the changelog covers this version", async () => {
  const { RELEASES } = await server.ssrLoadModule("/src/lib/changelog.ts");
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.ok(RELEASES.some((r) => r.version === version), `CHANGELOG.md says nothing about ${version}`);
  for (const r of RELEASES) assert.ok(/^\d+\.\d+\.\d+$/.test(r.version) && /^\d{4}-\d\d-\d\d$/.test(r.date) && r.changes.length, `${r.version} isn't written like the others`);
});

// Last, because from here on the store is saved.
test("keeps queued messages when the app closes on a busy chat", async () => {
  fresh({ status: "working", queue: [{ text: "next" }, { text: "after that" }] });
  const { items, ...thread } = chat("c");
  rust.saved = { state: { threads: [thread], settings: { autoName: false } }, chats: { c: items } };
  await store.restore();
  assert.equal(chat("c").status, "idle");
  assert.deepEqual(chat("c").queue.map((q) => q.text), ["next", "after that"]);
  assert.equal(rust.alive.size, 0, "nothing is sent until you say so");
});
