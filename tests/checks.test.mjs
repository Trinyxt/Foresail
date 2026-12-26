import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, commands, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

after(() => server.close());
const checks = await server.ssrLoadModule("/src/lib/checks.ts");

const idle = () => !["working", "waiting"].includes(chat("c").status);
const kinds = (kind) => chat("c").items.filter((i) => i.kind === kind);
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const agents = () => starts().filter((o) => o.command !== "checks");
const words = (o) => (o.input.startsWith("{") ? JSON.parse(o.input).message.content : o.input);
const ran = () => kinds("shell").filter((i) => i.check).map((i) => i.state);

/** A project with checks. `agent` gets each go of an agent, `results` says how each run of the checks ends. */
function project(thread, results, agent, { fixes = 2, command = "npm test" } = {}) {
  fresh(thread);
  store.setSettings({ checkFixes: fixes, goalMaxRounds: 20 });
  store.useStore.setState({ projects: [{ id: "p", name: "p", path: "C:/p", checks: command }] });
  let runs = 0;
  let goes = 0;
  rust.agent = (o) => {
    if (o.command !== "checks") return agent(goes++, o);
    const bad = results[Math.min(runs++, results.length - 1)];
    if (bad) o.say(bad);
    o.exit(bad ? 1 : 0);
  };
}
const change = () => (rust.files["a.ts"] = String(Math.random()));
const works = (n, { say, exit }) => (change(), claudeSays(say, `Go ${n}`), exit());

test("checks that pass cost nothing, and only run after changes", async () => {
  project({}, [""], (n, { say, exit }) => (n === 0 && change(), claudeSays(say, "Done"), exit()));
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), agents().length], [["done"], 1]);
  assert.match(words(agents()[0]), /^Fix it\n\n\(If you change files, `npm test` runs by itself/);
  assert.equal(kinds("user")[0].text, "Fix it");
  assert.equal(starts()[1].env.CI, "1");
  assert.equal(chat("c").items.at(-1).kind, "end");
  runner.send("c", "Why?");
  await until(() => idle() && kinds("end").length === 2);
  assert.deepEqual([ran(), agents().length], [["done"], 2]);
  assert.doesNotMatch(words(agents()[1]), /I ran/, "a pass isn't mentioned again");
});

test("a failure goes back to the same agent until it's fixed", async () => {
  project({}, ["a.ts:3 is wrong", ""], works);
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), agents().length, kinds("end").length, chat("c").status], [["failed", "done"], 2, 1, "idle"]);
  assert.match(words(agents()[1]), /\$ npm test\na\.ts:3 is wrong\n/);
  assert.ok(agents()[1].args.includes("s1"), "it carries on in its own session");
  assert.equal(kinds("shell")[0].sentTo, "Claude");
  const [save] = kinds("user")[0].saves;
  assert.equal(rust.snapshots[save.after]["a.ts"], rust.files["a.ts"], "one undo covers the fixes too");
});

test("it stops asking after the set number of tries, and says so with the next message", async () => {
  project({}, ["still wrong"], works);
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), agents().length], [["failed", "failed", "failed"], 3]);
  await until(() => rust.alerts.length);
  assert.match(rust.alerts.at(-1), /but the project's checks fail/);
  runner.send("c", "Hm");
  await until(() => kinds("user").length === 2 && agents().length === 4);
  assert.match(words(agents()[3]), /^After your last changes, I ran the project's checks and they failed:\n\n\$ npm test\nstill wrong\n\nHm/);
  await until(idle);
});

test("an agent that finds nothing to fix isn't asked again", async () => {
  project({}, ["was broken before"], (n, { say, exit }) => (n === 0 && change(), claudeSays(say, "Not mine"), exit()), { fixes: 3 });
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), agents().length], [["failed", "failed"], 2]);
});

test("just tells you when that's what you want, or when the command itself is wrong", async () => {
  project({}, ["wrong"], works, { fixes: 0 });
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), agents().length], [["failed"], 1]);
  project({}, ["'nmp' is not recognized as an internal or external command,"], works, { command: "nmp test" });
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), agents().length], [["stopped"], 1]);
  assert.equal(checks.mistyped("npm test", "'vitest' is not recognized as an internal or external command,"), false);
});

test("checks can be skipped, and end when you stop the chat", async () => {
  for (const [how, stopped] of [[() => runner.skipChecks("c"), false], [() => runner.stop("c"), true]]) {
    project({}, [""], works);
    const { agent } = rust;
    rust.agent = (o) => o.command !== "checks" && agent(o);
    runner.send("c", "Fix it");
    await until(() => ran()[0] === "running" && [...rust.alive.values()].some((o) => o.command === "checks"));
    how();
    await until(idle);
    await sleep(30);
    assert.deepEqual([ran(), agents().length, kinds("end").map((i) => i.stopped), rust.alive.size], [["stopped"], 1, [stopped], 0]);
  }
});

test("an agent that fails isn't checked", async () => {
  project({}, [""], (n, { exit }) => (change(), exit(1)));
  runner.send("c", "Fix it");
  await until(idle);
  assert.deepEqual([ran(), chat("c").status, kinds("error").length], [[], "failed", 1]);
});

test("an agent without a session is told what it did before", async () => {
  project({ agentId: "t" }, ["wrong", ""], (n, { say, exit }) => (change(), say(`Answer ${n}`), exit()));
  const { agents: all } = store.useStore.getState();
  store.useStore.setState({ agents: [...all, { id: "t", name: "Texty", driver: "text", command: "texty", args: ["{prompt}"], color: "#000" }] });
  runner.send("c", "Fix it");
  await until(idle);
  store.useStore.setState({ agents: all });
  assert.deepEqual([ran(), agents().length], [["failed", "done"], 2]);
  assert.match(agents()[1].args[0], /Fix it[\s\S]*You've done that already, and said:\n\nAnswer 0[\s\S]*wrong/);
});

test("a goal doesn't end while the checks fail, unless nothing is left to change", async () => {
  const goal = (text) => commands.commandsFor(store.useStore.getState().agents.find((a) => a.id === "claude"), "C:/p", chat("c")).find((c) => c.name === "goal").run(text, []);
  project({}, ["wrong", ""], (n, { say, exit }) => (change(), claudeSays(say, "Done.\n$stopgoal"), exit()));
  goal("fix the build");
  await until(() => idle() && kinds("user").length === 2 && !chat("c").queue.length);
  assert.deepEqual([ran(), agents().length], [["failed", "done"], 2]);
  assert.match(words(agents()[1]), /^After your last changes, I ran[\s\S]*wrong[\s\S]*the project's checks fail after your last changes, so the goal isn't finished/);
  assert.deepEqual(kinds("text").map((i) => i.text), ["Done.", "Done.", "The goal ended after 2 rounds."]);
  project({}, ["wrong"], (n, { say, exit }) => (n === 0 && change(), claudeSays(say, "I need you.\n$stopgoal"), exit()));
  goal("fix the build");
  await until(() => idle() && kinds("user").length === 2 && !chat("c").queue.length);
  assert.equal(kinds("text").at(-1).text, "The goal ended after 2 rounds, but the project's checks still fail.");
  assert.deepEqual(ran(), ["failed", "failed"]);
});

test("a team's coder fixes failing checks before the checker starts", async () => {
  const heard = [];
  project({ team: true }, ["wrong", ""], (n, o) => {
    const text = words(o);
    heard.push(text);
    if (/You are the planner/.test(text)) claudeSays(o.say, "The plan");
    else if (/You are the checker/.test(text)) claudeSays(o.say, "Good.\n[verdict: pass]");
    else change(), claudeSays(o.say, "Coded");
    o.exit();
  });
  rust.lines = "-old\n+new";
  runner.send("c", "Build it");
  await until(idle, 9000);
  rust.lines = null;
  assert.deepEqual([ran(), kinds("step").map((i) => i.role), chat("c").status], [["failed", "done"], ["plan", "code", "code", "check"], "idle"]);
  assert.match(heard[1], /`npm test` runs by itself/);
  assert.match(heard[2], /\$ npm test\nwrong/);
  assert.match(heard[3], /What changed in them:\n\n-old\n\+new[\s\S]*They pass, so don't run them again/);
});

test("a long output is cut down to what went wrong", () => {
  const passed = Array.from({ length: 4000 }, (_, n) => `✔ handles case ${n} without an error (1ms)`);
  const out = [...passed.slice(0, 2000), "✖ parses dates", "  AssertionError: 3 !== 4", "    at parse.test.ts:12", ...passed.slice(2000), "ℹ pass 4000", "ℹ fail 1"].join("\n");
  const short = checks.brief(out);
  assert.ok(short.length < 7000, String(short.length));
  assert.match(short, /✖ parses dates\n {2}AssertionError: 3 !== 4\n {4}at parse\.test\.ts:12/);
  assert.match(short, /ℹ fail 1$/);
  assert.equal(checks.brief("all of it"), "all of it");
});
