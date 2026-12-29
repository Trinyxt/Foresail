import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { answers, chat, claudeSays, commands, fresh, given, runner, rust, server, store, until, use } from "./app.mjs";

const skills = await server.ssrLoadModule("/src/lib/skills.ts");
const keys = await server.ssrLoadModule("/src/lib/keys.ts");
const { useStore } = store;
const skill = (name, ...from) => ({ from, folder: name, name, hint: `About ${name}. ${"More of it. ".repeat(40)}`, path: `C:/skills/${name}/SKILL.md` });
const agent = (id) => useStore.getState().agents.find((a) => a.id === id);
const set = (settings) => useStore.setState((s) => ({ settings: { ...s.settings, ...settings } }));
const codexSays = ({ say, exit }, text) => {
  say({ type: "thread.started", thread_id: "t1" });
  say({ type: "item.completed", item: { type: "agent_message", text } });
  say({ type: "turn.completed", usage: { input_tokens: 5, output_tokens: 1 } });
  exit();
};
const done = () => until(() => chat("c").status === "idle" && chat("c").items.at(-1)?.kind === "end");
const starts = () => rust.calls.filter(([n]) => n === "agent_start").map(([, o]) => o);

beforeEach(() => {
  fresh({ agentId: "codex" });
  set({ skillsOff: [], shareSkills: true, keys: [] });
  useStore.setState((s) => ({ extras: { ...s.extras, skills: [skill("tides", "claude"), skill("knots", "codex"), skill("ropes", "claude", "codex"), skill("sails", "agents")] }, projects: [{ id: "p", name: "p", path: "C:/p" }] }));
});

test("agents are lent the skills they don't have", () => {
  const names = (id) => skills.lentTo(agent(id)).map((s) => s.name);
  assert.deepEqual(names("codex"), ["tides"]);
  assert.deepEqual(names("claude"), ["knots", "sails"]);
  set({ skillsOff: ["tides"] });
  assert.deepEqual(names("codex"), []);
  set({ skillsOff: [], shareSkills: false });
  assert.deepEqual(names("claude"), []);
});

test("the list stays short", () => {
  useStore.setState((s) => ({ extras: { ...s.extras, skills: Array.from({ length: 200 }, (_, i) => skill(`skill-${i}`, "claude")) } }));
  const note = skills.skillsNote(agent("codex"), "C:/p");
  assert.ok(note.length < 4500 && note.includes("skill-0:") && !note.includes("skill-199:"));
});

test("Codex hears about them once, with the first message", async () => {
  const heard = [];
  rust.agent = (o) => (heard.push(JSON.stringify(o)), codexSays(o, "Hello."));
  runner.send("c", "Hi");
  await done();
  runner.send("c", "Again");
  await until(() => heard.length === 2);
  await done();
  assert.ok(heard[0].includes("In C:/skills/<name>/SKILL.md:") && heard[0].includes("- tides: About tides.") && !heard[0].includes("knots"));
  assert.ok(!heard[1].includes("tides"));
});

test("a skill can be started by its name", async () => {
  const heard = [];
  rust.agent = (o) => (heard.push(JSON.stringify(o)), codexSays(o, "Done."));
  const own = commands.commandsFor(agent("codex"), "C:/p", chat("c")).find((c) => c.name === "tides");
  own.run("for Friday", []);
  await done();
  assert.equal(chat("c").items[0].display ?? chat("c").items[0].text, "/tides for Friday");
  assert.ok(heard[0].includes("Use the user's skill"));
});

test("on another computer they're read through the app", async () => {
  fresh({ agentId: "codex", cwd: "ssh://studio/srv/app" });
  answers.skill_read = ({ path, file }) => `${path} ${file}`;
  let run, finish;
  rust.agent = (o) => ((run = o.run), (finish = () => codexSays(o, "Done.")));
  runner.send("c", "Hi");
  await until(() => run);
  assert.ok((await given(run)).includes("read_skill"));
  assert.equal(await use(run, "read_skill", { name: "tides" }), "C:/skills/tides/SKILL.md SKILL.md");
  assert.match(await use(run, "read_skill", { name: "knots" }), /^ERROR/);
  assert.ok(!starts()[0].secrets?.length);
  finish();
  await done();
});

test("agents get the names of keys, and the value only goes to safe keeping", async () => {
  rust.agent = (o) => codexSays(o, "Hello.");
  await keys.saveKey("", "HARBOUR_KEY", "made-up-4417");
  await keys.saveKey("p", "TIDE_KEY", "made-up-5528");
  await keys.saveKey("p", "HARBOUR_KEY", "made-up-6639");
  assert.ok(!JSON.stringify(useStore.getState()).includes("made-up-"));
  runner.send("c", "Hi");
  await done();
  const [first] = starts();
  assert.deepEqual(first.secrets.map((s) => `${s.id} ${s.as}`), ["keys-p TIDE_KEY", "keys-p HARBOUR_KEY"]);
  assert.match(JSON.stringify(first), /environment variables: TIDE_KEY, HARBOUR_KEY/);
  runner.send("c", "Again");
  await until(() => starts().length === 2);
  await done();
  assert.ok(!JSON.stringify(starts()[1]).includes("environment variables"));
  // It hears about a change.
  await keys.removeKey("p", "TIDE_KEY");
  runner.send("c", "Once more");
  await until(() => starts().length === 3);
  await done();
  assert.match(JSON.stringify(starts()[2]), /environment variables: HARBOUR_KEY/);
  assert.equal(starts()[2].secrets.length, 1);
});

test("Claude is told every time it starts", async () => {
  fresh();
  rust.agent = ({ say }) => claudeSays(say, "Hello.");
  await keys.saveKey("", "HARBOUR_KEY", "made-up-4417");
  runner.send("c", "Hi");
  await done();
  const [o] = starts();
  assert.match(JSON.stringify(o.args), /HARBOUR_KEY/);
  assert.match(JSON.stringify(o.args), /knots/);
});

test("names that would break something are turned down", () => {
  assert.ok(keys.problemWithKey("PATH", "long enough") && keys.problemWithKey("1A", "long enough") && keys.problemWithKey("A", "abc"));
  assert.equal(keys.problemWithKey("STRIPE_TEST_KEY", "long enough"), undefined);
});
