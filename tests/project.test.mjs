import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

after(() => server.close());
const mentions = await server.ssrLoadModule("/src/lib/mentions.ts");
const notes = await server.ssrLoadModule("/src/lib/notes.ts");

const idle = () => !["working", "waiting"].includes(chat("c").status);
const kinds = (kind) => chat("c").items.filter((i) => i.kind === kind);
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const words = (o) => (o.input.startsWith("{") ? JSON.parse(o.input).message.content : o.input);
const written = () => rust.calls.filter(([name]) => name === "agent_write").map(([, o]) => JSON.parse(o.line)).filter((m) => m.type === "user");
const project = () => store.useStore.getState().projects[0];

function setUp(thread, more, agent, agents) {
  fresh(thread, agents);
  store.setSettings({ notes: true, checkFixes: 2 });
  store.useStore.setState({ projects: [{ id: "p", name: "p", path: "C:/main", ...more }] });
  rust.agent = agent;
}

test("notes are kept, taken out of the reply, and given to the next chat once", async () => {
  setUp({}, { notes: "Old fact" }, ({ say, exit }) => (claudeSays(say, "All done.\n\n[note: Tests need a build first]\n- [note: old FACT]"), exit()));
  runner.send("c", "Fix it");
  await until(idle);
  assert.match(words(starts()[0]), /^Notes about this project[^\n]*\n- Old fact\n\n---\n\nFix it\n\n\(If you find out/);
  assert.equal(kinds("user")[0].text, "Fix it");
  assert.deepEqual([kinds("text")[0].text, kinds("text")[0].noted], ["All done.", ["Tests need a build first"]]);
  assert.equal(project().notes, "Old fact\nTests need a build first");
  runner.send("c", "More");
  await until(() => idle() && starts().length === 2);
  assert.equal(words(starts()[1]), "More");
  notes.removeNote("c", kinds("text")[0].id, "Tests need a build first");
  assert.equal(project().notes, "Old fact");
  assert.deepEqual(kinds("text")[0].noted, []);
});

test("notes stay short, and do nothing when they're off", async () => {
  const full = "x".repeat(notes.NOTES_ROOM - 5);
  const agent = ({ say, exit }) => (claudeSays(say, "Hi\n[note: one more thing]"), exit());
  setUp({}, { notes: full }, agent);
  runner.send("c", "Go");
  await until(idle);
  assert.deepEqual([project().notes, kinds("text")[0].text, kinds("text")[0].noted], [full, "Hi", undefined]);
  setUp({}, { notes: "Old fact" }, agent);
  store.setSettings({ notes: false });
  runner.send("c", "Go");
  await until(idle);
  assert.deepEqual([words(starts()[0]), project().notes], ["Go", "Old fact"]);
});

test("a copy is made ready once, before the agent starts", async () => {
  const seen = [];
  rust.missed = ["gone.env"];
  setUp({ unready: true }, { setup: "npm ci", copies: [".env", "gone.env"] }, (o) => {
    seen.push(o.command);
    if (o.command === "checks") return o.exit(0);
    claudeSays(o.say, "Ok");
    o.exit();
  });
  runner.send("c", "Go");
  await until(idle);
  assert.deepEqual(rust.calls.find(([n]) => n === "copy_files")[1], { project: "C:/main", copy: "C:/p", files: [".env", "gone.env"] });
  assert.deepEqual(seen, ["checks", "claude"]);
  assert.deepEqual(kinds("shell").map((i) => [i.setup, i.state]), [[true, "done"]]);
  assert.match(words(starts()[1]), /couldn't be brought into it: gone\.env\)$/);
  runner.send("c", "Again");
  await until(() => idle() && seen.length === 3);
  assert.equal(seen[2], "claude");
  assert.doesNotMatch(words(starts()[2]), /npm ci/);
  rust.missed = [];
});

test("the agent is told when setup fails, and stopping halfway starts it over", async () => {
  let mode = "hang";
  setUp({ unready: true }, { setup: "npm ci" }, (o) => {
    if (o.command === "checks") return mode === "hang" ? undefined : (o.say("no lockfile"), o.exit(1));
    claudeSays(o.say, "Ok");
    o.exit();
  });
  runner.send("c", "Go");
  await until(() => rust.alive.size === 1);
  await sleep(20);
  runner.stop("c");
  await sleep(30);
  assert.deepEqual([chat("c").status, chat("c").unready, starts().length, kinds("shell")[0].state], ["idle", true, 1, "stopped"]);
  mode = "fail";
  runner.send("c", "Go");
  await until(idle);
  assert.match(words(starts()[2]), /gets it ready failed:\n\n\$ npm ci\n[\s\S]*no lockfile/);
  assert.equal(chat("c").unready, undefined);
});

const working = (say) => say({ type: "system", subtype: "init", session_id: "s1" });

test("Claude is told something while it works", async () => {
  let say, exit;
  setUp({}, {}, (o) => (({ say, exit } = o), working(say)));
  runner.send("c", "Start");
  await until(() => say);
  await sleep(10);
  runner.send("c", "Use tabs");
  assert.equal(chat("c").queue.length, 1);
  await runner.sendNow("c", chat("c").queue[0]);
  const [told] = written();
  assert.deepEqual([told.message.content, told.priority, chat("c").queue.length], ["Use tabs", "next", 0]);
  say({ type: "user", uuid: told.uuid, isReplay: true, message: { role: "user", content: "Use tabs" } });
  claudeSays(say, "Tabs it is");
  exit();
  await until(idle);
  assert.deepEqual([starts().length, kinds("user").map((i) => [i.text, i.steer])], [1, [["Start", undefined], ["Use tabs", true]]]);
});

test("what Claude never read goes back in line", async () => {
  let say, exit;
  let go = 0;
  setUp({}, {}, (o) => {
    if (go++) return claudeSays(o.say, "Got it"), o.exit();
    ({ say, exit } = o);
    working(say);
  });
  runner.send("c", "Start");
  await until(() => say);
  await sleep(10);
  runner.send("c", "Too late");
  await runner.sendNow("c", chat("c").queue[0]);
  claudeSays(say, "Done");
  exit();
  await until(() => idle() && go === 2);
  assert.equal(words(starts()[1]), "Too late");
  assert.deepEqual(kinds("user").map((i) => [i.text, i.steer]), [["Start", undefined], ["Too late", undefined]]);
});

test("Codex is stopped and carries on with it, but commands and goals wait", async () => {
  let go = 0;
  setUp({ agentId: "codex" }, {}, ({ say, exit }) => {
    say({ type: "thread.started", thread_id: "t1" });
    if (go++) say({ type: "turn.completed" }), exit();
  });
  runner.send("c", "Start");
  await until(() => chat("c").sessions.codex);
  runner.send("c", "/review");
  assert.equal(runner.canSendNow("c", chat("c").queue[0]), false);
  runner.send("c", "Use tabs");
  await runner.sendNow("c", chat("c").queue[1]);
  await until(() => idle() && go >= 2);
  assert.match(words(starts()[1]), /^Use tabs\n\n\(I stopped you to say this/);
  assert.equal(kinds("user")[1].text, "Use tabs");
});

test("files are found by name and put in the message", () => {
  const { mentionAt, matchFiles, putMention } = mentions;
  assert.deepEqual(mentionAt("Fix @par", 8), { typed: "par", from: 4 });
  for (const no of ["me@site", "Fix @par now", "!echo @a", "Fix"]) assert.equal(mentionAt(no, no.length), null);
  const files = ["docs/parse/old.md", "src/lib/deep/parse.ts", "src/parse.ts", "src/myparse.ts", "a.ts"];
  assert.deepEqual(matchFiles(files, "Parse"), ["src/parse.ts", "src/lib/deep/parse.ts", "src/myparse.ts", "docs/parse/old.md"]);
  assert.deepEqual(matchFiles(files, "lib\\deep"), ["src/lib/deep/parse.ts"]);
  assert.deepEqual(putMention("Fix @par now", 4, 8, "src/parse.ts"), { text: "Fix @src/parse.ts now", caret: 18 });
  assert.equal(putMention("@a", 0, 2, "a b.ts").text, '@"a b.ts" ');
});
