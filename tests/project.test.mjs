import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

after(() => server.close());
const mentions = await server.ssrLoadModule("/src/lib/mentions.ts");
const notes = await server.ssrLoadModule("/src/lib/notes.ts");
const comments = await server.ssrLoadModule("/src/lib/comments.ts");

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

test("Codex is stopped and carries on with it", async () => {
  let go = 0;
  setUp({ agentId: "codex" }, {}, ({ say, exit }) => {
    say({ type: "thread.started", thread_id: "t1" });
    if (go++) say({ type: "turn.completed" }), exit();
  });
  runner.send("c", "Start");
  await until(() => chat("c").sessions.codex);
  runner.send("c", "Keep going until it's done", [], undefined, { display: "/goal It", goal: { task: "It", round: 1, most: 3 } });
  runner.send("c", "Use tabs");
  await runner.sendNow("c", chat("c").queue[1]);
  await until(() => idle() && go >= 2);
  assert.match(words(starts()[1]), /^Use tabs\n\n\(I stopped you to say this/);
  assert.equal(kinds("user")[1].text, "Use tabs");
});

/** Claude at work, having said which commands are skills. It ends each later turn by itself. */
function claudeWorks(more = {}, settings = {}) {
  const it = {};
  let go = 0;
  setUp({}, {}, (o) => {
    if (go++) return claudeSays(o.say, "Did it"), o.exit();
    Object.assign(it, o);
    o.say({ type: "system", subtype: "init", session_id: "s1", skills: ["caveman"], ...more });
  });
  store.setSettings({ sendNow: "commands", ...settings });
  store.useStore.setState((s) => ({ commands: { ...s.commands, "claude C:/p": [{ name: "caveman" }, { name: "context" }] } }));
  runner.send("c", "Start");
  return until(() => it.say).then(() => sleep(10)).then(() => it);
}
const texts = () => kinds("user").map((i) => [i.text, i.steer]);
const waiting = () => chat("c").queue.map((q) => q.display ?? q.text);

test("a skill typed while Claude works is run at its next step", async () => {
  const { say, exit } = await claudeWorks();
  runner.sendTyped("c", "/caveman ultra \"x\"");
  await until(() => written().length);
  const [told] = written();
  assert.match(told.message.content, /^The user ran the command \/caveman[^]*input: \{"skill":"caveman","args":"ultra \\"x\\""\}\. Then carry on/);
  assert.deepEqual([waiting(), texts()[1]], [[], ["/caveman ultra \"x\"", true]]);
  // Never read, so it's sent again the usual way.
  claudeSays(say, "Done"), exit();
  await until(() => idle() && starts().length === 2);
  assert.equal(words(starts()[1]), "/caveman ultra \"x\"");
});

test("a command that needs its own turn runs at once, and then the work goes on", async () => {
  const { say } = await claudeWorks();
  say({ type: "assistant", uuid: "a1", message: { content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "ls" } }] } });
  await until(() => kinds("tool").length);
  runner.sendTyped("c", "/context");
  await until(() => idle() && starts().length === 3);
  assert.deepEqual([words(starts()[1]), words(starts()[2])], ["/context", "Carry on from where you were stopped."]);
  assert.deepEqual(texts().map(([t]) => t), ["Start", "/context", "Continue"]);
});

test("what's written out for a command goes along, and shows as the command", async () => {
  await claudeWorks();
  runner.sendTyped("c", "Look at git status", [], { display: "/commit" });
  await until(() => written().length);
  assert.equal(written()[0].message.content, "Look at git status");
  assert.deepEqual([kinds("user")[1].text, kinds("user")[1].sent], ["/commit", "Look at git status"]);
  runner.stop("c");
});

test("the setting decides what doesn't wait", async () => {
  const goal = { display: "/goal It", goal: { task: "It", round: 1, most: 3 } };
  await claudeWorks();
  runner.sendTyped("c", "Use tabs"), runner.sendTyped("c", "/usr/bin is empty"), runner.sendTyped("c", "Keep going", [], goal);
  await sleep(300);
  assert.deepEqual([written().length, waiting()], [0, ["Use tabs", "/usr/bin is empty", "/goal It"]]);
  // It would take a message that starts with a slash for a command.
  await runner.sendNow("c", chat("c").queue[1]);
  assert.equal(written()[0].message.content, "(Sent while you were working.)\n\n/usr/bin is empty");
  runner.stop("c");

  await claudeWorks({}, { sendNow: "all" });
  runner.sendTyped("c", "Use tabs");
  await until(() => written().length);
  assert.deepEqual([written()[0].message.content, waiting()], ["Use tabs", []]);
  runner.stop("c");

  await claudeWorks({}, { sendNow: "none" });
  runner.sendTyped("c", "/caveman");
  await sleep(300);
  assert.deepEqual([written().length, waiting(), runner.wayNow("c", chat("c").queue[0])], [0, ["/caveman"], "skill"]);
  runner.stop("c");
});

test("subagents at work aren't lost to a command by itself, only when someone presses the button", async () => {
  await claudeWorks();
  store.patchThread("c", (t) => ({ items: [...t.items, { id: "h", kind: "helper", task: "Look", state: "running", steps: [] }] }));
  runner.sendTyped("c", "/context");
  await sleep(300);
  assert.deepEqual([waiting(), runner.wayNow("c", chat("c").queue[0])], [["/context"], "turn"]);
  runner.stop("c");
});

test("a message sent right after another one doesn't make Codex miss the first", async () => {
  let go = 0;
  setUp({ agentId: "codex" }, {}, ({ say, exit }) => {
    say({ type: "thread.started", thread_id: "t1" });
    if (go++) say({ type: "turn.completed" }), exit();
  });
  store.setSettings({ sendNow: "all" });
  runner.send("c", "Paint it blue");
  await until(() => chat("c").sessions.codex);
  runner.sendTyped("c", "Use tabs");
  await until(() => idle() && go >= 2);
  assert.match(words(starts()[1]), /^Use tabs\n\n\(I stopped you[^]*just before this:\n\nPaint it blue$/);
  store.setSettings({ sendNow: "commands" });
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

test("files anywhere on the PC can be reached, one folder at a time", () => {
  const { mentionAt, matchFiles, putMention, folderIn } = mentions;
  assert.equal(folderIn("C:\\Users\\je"), "C:\\Users\\");
  assert.equal(folderIn("~/Down"), "~/");
  for (const no of ["src/lib", "\\\\server\\share", "C:"]) assert.equal(folderIn(no), "");
  const own = ["C:\\Users\\a\\Downloads\\new setup.exe", "C:\\Users\\a\\Downloads\\Setup(1).exe"];
  assert.deepEqual(matchFiles(own, "", 50, true), own);
  assert.deepEqual(matchFiles(own, "setup", 50, true), [own[1], own[0]]);
  assert.deepEqual(matchFiles(own, "users", 50, true), []);
  // A folder stays open, in quotes once there's a space in it.
  let at = putMention("See @C:\\Pro", 4, 11, "C:\\Program Files\\");
  assert.equal(at.text, 'See @"C:\\Program Files\\');
  assert.deepEqual(mentionAt(at.text + "ap", at.caret + 2), { typed: "C:\\Program Files\\ap", from: 4 });
  at = putMention(at.text + "ap", 4, at.caret + 2, "C:\\Program Files\\app.exe");
  assert.equal(at.text, 'See @"C:\\Program Files\\app.exe" ');
  assert.equal(mentionAt(at.text, at.caret), null);
});

test("comments keep to their line as it moves, and go out as one message", () => {
  const { linesOf, placeOf, commentsMessage } = comments;
  const lines = linesOf("a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n top\n-old\n+new\n end\n@@ -20 +20,2 @@ fn\n x\n+new\n\\ No newline at end of file\n");
  assert.deepEqual(lines.map((l) => l && `${l.number}${l.sign}${l.text}`), [null, "1 top", "2-old", "2+new", "3 end", null, "20 x", "21+new"]);
  assert.deepEqual([placeOf({ sign: "+", text: "new", number: 18 }, lines), placeOf({ sign: "+", text: "gone", number: 1 }, lines)], [7, -1]);
  const said = commentsMessage([{ path: "a.ts", sign: "+", number: 2, text: "  new", words: "Use old " }, { path: "a.ts", sign: "-", number: 2, text: "", words: "Keep it" }]);
  assert.equal(said, "Comments on the changes:\n\na.ts, line 2:\n> new\nUse old\n\na.ts, a line you removed:\n> (an empty line)\nKeep it");
});

const uses = (say, id, command, output, failed = true) => {
  say({ type: "assistant", uuid: `u${id}`, message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
  say({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output, is_error: failed }] } });
};

test("Claude is told once when it goes in circles, and then you are", async () => {
  let say, exit;
  setUp({}, {}, (o) => (({ say, exit } = o), working(say)));
  runner.send("c", "Start");
  await until(() => say);
  await sleep(10);
  const fail = (n, output) => (uses(say, n, "npm test", output), sleep(50));
  // Fewer failing tests is progress, and so is something that works.
  await fail("a", "3 failed in 1.2s");
  await fail("b", "2 failed in 1.2s");
  await fail("c", "2 failed in 3.4s");
  uses(say, "ok", "npm test", "2 failed in 1.0s", false);
  await fail("d", "2 failed in 1s");
  await fail("e", "2 failed in 2s");
  assert.equal(kinds("stuck").length, 0);
  await fail("f", "2 failed in 3s");
  assert.deepEqual(kinds("stuck").map((i) => [i.told, i.times, i.what]), [[true, 3, "Run npm test"]]);
  assert.match(written()[0].message.content, /failed 3 times in the same way: Run npm test/);
  assert.equal(rust.alerts.length, 0);
  say({ type: "user", uuid: written()[0].uuid, isReplay: true, message: { role: "user", content: "x" } });
  for (const n of ["g", "h", "i"]) await fail(n, "2 failed in 3s");
  assert.deepEqual([kinds("stuck").map((i) => i.told), written().length, rust.alerts.length], [[true, false], 1, 1]);
  claudeSays(say, "Done");
  exit();
  await until(idle);
});

test("Codex going in circles can be stopped and told, and the setting turns it all off", async () => {
  const circles = ({ say }) => {
    say({ type: "thread.started", thread_id: "t1" });
    for (const n of [1, 2, 3]) say({ type: "item.completed", item: { id: `i${n}`, type: "command_execution", command: "npm test", aggregated_output: "no", exit_code: 1, status: "failed" } });
  };
  let go = 0;
  setUp({ agentId: "codex" }, {}, (o) => (go++ ? (o.say({ type: "turn.completed" }), o.exit()) : circles(o)));
  runner.send("c", "Start");
  await until(() => kinds("stuck").length);
  assert.equal(kinds("stuck")[0].told, false);
  runner.nudgeNow("c", kinds("stuck")[0]);
  await until(() => idle() && go === 2);
  assert.match(words(starts()[1]), /failed 3 times in the same way/);
  assert.equal(kinds("stuck")[0].told, true);
  setUp({ agentId: "codex" }, {}, circles);
  store.setSettings({ nudge: false });
  runner.send("c", "Start");
  await until(() => kinds("tool").length === 3);
  await sleep(50);
  assert.equal(kinds("stuck").length, 0);
  runner.stop("c");
  store.setSettings({ nudge: true });
});
