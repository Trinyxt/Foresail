import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, store, until, workflows } from "./app.mjs";

after(() => server.close());
const { limitEnds, timeIn } = await server.ssrLoadModule("/src/lib/limits.ts");
const comments = await server.ssrLoadModule("/src/lib/comments.ts");
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const at = (...parts) => new Date(...parts).getTime();
const HOUR = 3_600_000;
const sent = (o) => ((c) => (typeof c === "string" ? c : c.map((p) => p.text ?? "").join("")))(JSON.parse(o.input).message.content);
const words = (o) => (o.input.startsWith("{") ? sent(o) : o.input);
/** The first look only finds out that time has passed. */
const later = (now) => (runner.carryOnDue(now - 1000), runner.carryOnDue(now));

const claudeStops = ({ say, exit }, info = {}) => {
  say({ type: "system", subtype: "init", session_id: "s1" });
  say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: Math.round((Date.now() + HOUR) / 1000), rateLimitType: "five_hour", isUsingOverage: false, ...info } });
  say({ type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit · resets 7:34pm (Europe/London)" }] } });
  say({ type: "result", subtype: "success", is_error: true, result: "" });
  exit(1);
};
const rests = () => until(() => !runner.runOf("c"));
const stopped = () => until(() => chat("c").status !== "working" && starts().length);

beforeEach(() => fresh());

test("reads when a limit resets from what agents say", () => {
  const now = at(2026, 11, 27, 16, 10);
  for (const [text, want] of [
    ["You've hit your session limit · resets 7:34pm (Europe/London)", at(2026, 11, 27, 19, 34)],
    ["You've hit your limit · resets 3am", at(2026, 11, 28, 3)],
    ["You've hit your weekly limit · resets Jan 5 at 12pm", at(2027, 0, 5, 12)],
    ["You've hit your weekly limit · resets Dec 30, 12:30am", at(2026, 11, 30, 0, 30)],
    ["You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 7:34 PM.", at(2026, 11, 27, 19, 34)],
    ["You've hit your usage limit. Try again at Jan 2nd, 2027 9:05 AM.", at(2027, 0, 2, 9, 5)],
    ["Individual quota reached. Resets in 31h0m14s.", now + 31 * HOUR + 14_000],
    ["Try again in 2 days 3 hours", now + 51 * HOUR],
    ["Claude AI usage limit reached|1798400000", 1798400000000],
    ["resets 16:05", at(2026, 11, 27, 16, 5)],
    ["Try again later.", undefined],
    ["Resets soon, in version 3", undefined],
  ]) assert.equal(timeIn(text, now), want, text);
});

test("only waits for limits that reset by themselves, and only when it's known when", () => {
  const now = at(2026, 11, 27, 16, 10);
  const soon = now + HOUR;
  const known = [{ span: "short", used: 100, resetsAt: soon }, { span: "week", used: 40, resetsAt: soon * 2 }];
  assert.equal(limitEnds("You've hit your usage limit.", undefined, known, now), soon + 30_000);
  assert.equal(limitEnds("anything", soon, [], now), soon + 30_000);
  assert.equal(limitEnds("You've hit your limit · resets 4:05pm", undefined, [], now), now + 300_000, "one that should be over isn't tried straight away");
  for (const text of ["You've hit your usage limit.", "You've hit your monthly spend limit. Try again at 7:34 PM", "You're out of usage credits. Resets 7:34pm", "Quota exceeded. Check your plan and billing details.", "Port 3000 is taken. Try again at 7:34 PM", ""]) assert.equal(limitEnds(text, undefined, [], now), undefined, text);
});

test("a chat waits for the limit to reset, then carries on in the same session", async () => {
  rust.agent = (a) => claudeStops(a);
  runner.send("c", "build the thing");
  await stopped();
  const { limited, status } = chat("c");
  assert.deepEqual([status, limited.agentId, limited.message.text], ["idle", "claude", "build the thing"]);
  assert.ok(Math.abs(limited.until - Date.now() - HOUR) < 60_000);
  assert.match(rust.alerts.at(-1), /carries on by itself at/);
  rust.agent = ({ say, exit }) => (claudeSays(say, "Done."), exit());
  later(limited.until - 5000);
  assert.equal(starts().length, 1, "not before it's time");
  runner.carryOnDue(limited.until + 10 * HOUR);
  assert.equal(starts().length, 1, "not in the moment the computer wakes up");
  runner.carryOnDue(limited.until + 10 * HOUR + 30_000);
  await until(() => starts().length === 2 && chat("c").status === "idle" && chat("c").items.at(-1).kind === "end");
  assert.ok(starts()[1].args.includes("s1"));
  assert.match(sent(starts()[1]), /Carry on where you left off/);
  assert.doesNotMatch(sent(starts()[1]), /build the thing/, "it knows already");
  assert.equal(chat("c").limited, undefined);
  later(limited.until + 11 * HOUR);
  assert.equal(starts().length, 2, "only once");
});

test("hitting the limit again waits again, and still remembers what was asked", async () => {
  rust.agent = (a) => claudeStops(a);
  runner.send("c", "build the thing");
  await stopped();
  runner.carryOnNow("c");
  await until(() => starts().length === 2 && chat("c").status !== "working");
  assert.equal(chat("c").limited.message.text, "build the thing");
});

test("another agent can take over, and is told what it was about", async () => {
  rust.agent = (a) => claudeStops(a);
  runner.send("c", "build the thing");
  await stopped();
  store.patchThread("c", () => ({ agentId: "codex" }));
  rust.agent = ({ say, exit }) => (say({ type: "turn.completed" }), exit());
  runner.carryOnNow("c");
  await until(() => starts().length === 2);
  await rests();
  assert.match(words(starts()[1]), /cut short by a usage limit[\s\S]*build the thing/);
});

test("Codex and agents that only print text wait too", async () => {
  fresh({ agentId: "codex" });
  rust.agent = ({ say, exit }) => (say({ type: "thread.started", thread_id: "x1" }), say({ type: "turn.failed", error: { message: "You've hit your usage limit. Upgrade to Pro or try again in 2 hours." } }), exit(1));
  runner.send("c", "go");
  await stopped();
  assert.ok(Math.abs(chat("c").limited.until - Date.now() - 2 * HOUR) < 60_000);

  const usual = store.useStore.getState().agents;
  for (const stream of ["out", "err"]) {
    fresh({ agentId: "words" }, [...usual, { id: "words", name: "Words", command: "words", args: ["{prompt}"], driver: "text", color: "#000", models: [] }]);
    rust.agent = ({ say, print, exit }) => ((stream === "out" ? say : print)("Individual quota reached. Resets in 1h0m14s."), exit(1));
    runner.send("c", "go");
    await stopped();
    assert.ok(Math.abs(chat("c").limited.until - Date.now() - HOUR) < 60_000, stream);
  }
  // It has no session, so it's told again.
  rust.agent = ({ say, exit }) => (say("Done."), exit());
  runner.carryOnNow("c");
  await until(() => starts().length === 2);
  assert.match(starts()[1].args[0], /Look at what's done already[\s\S]*go$/);
  await rests();
  store.useStore.setState({ agents: usual });
});

test("other failures don't wait, and neither do limits that extra usage covers", async () => {
  rust.agent = ({ say, exit }) => {
    say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: Date.now() / 1000 + 999, isUsingOverage: true } });
    say({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["The network is down."] });
    exit(1);
  };
  runner.send("c", "go");
  await stopped();
  assert.deepEqual([chat("c").status, chat("c").limited], ["failed", undefined]);
});

test("cancelling, archiving, a new message and an old limit all keep it from carrying on by itself", async () => {
  const wait = (more) => fresh({ sessions: { claude: "s1" }, limited: { until: Date.now(), agentId: "claude", message: { text: "go" } }, ...more });
  wait();
  runner.stayStopped("c");
  later(Date.now() + 1000);
  assert.deepEqual([starts().length, chat("c").status], [0, "failed"]);
  wait({ settled: true });
  later(Date.now() + 1000);
  assert.equal(starts().length, 0);
  wait({ limited: { until: Date.now() - 30 * HOUR, agentId: "claude", message: { text: "go" } } });
  later(Date.now());
  assert.equal(starts().length, 0, "after a day it's up to the person");
  runner.carryOnNow("c");
  await until(() => starts().length === 1);
  runner.stop("c");
  wait();
  runner.send("c", "something else");
  assert.equal(chat("c").limited, undefined);
  runner.stop("c");
  wait({ limited: { until: Date.now() + HOUR, agentId: "claude", message: { text: "go" } } });
  workflows.forkThread("c", "Copy");
  assert.equal(store.useStore.getState().threads[0].limited, undefined);
});

test("goals, swarms and queued messages go on after the wait", async () => {
  rust.agent = (a) => claudeStops(a);
  workflows.runGoal("c", "make the tests pass");
  await stopped();
  assert.equal(chat("c").limited.message.goal.round, 1);
  runner.carryOnNow("c");
  await until(() => starts().length === 2 && chat("c").status !== "working");
  assert.equal(chat("c").limited.message.goal.round, 1);

  fresh();
  rust.agent = (a) => claudeStops(a);
  workflows.sendCommand("c", "/swarm translate it");
  store.patchThread("c", () => ({ queue: [{ text: "and then this" }] }));
  await stopped();
  assert.equal(chat("c").queue.length, 1, "it waits its turn");
  rust.agent = ({ say, exit }) => (claudeSays(say, "Done."), exit());
  runner.carryOnNow("c");
  await until(() => starts().length === 3 && !chat("c").queue.length);
  await rests();
  assert.ok(chat("c").items.filter((i) => i.kind === "user").at(-2).text.startsWith("/swarm "));
});

test("a team stops where the limit is, instead of coding without a plan", async () => {
  fresh({ team: true });
  rust.agent = (a) => claudeStops(a);
  runner.send("c", "build the thing");
  await stopped();
  assert.equal(starts().length, 1);
  assert.equal(chat("c").limited.agentId, "claude");
});

test("a waiting chat and unsent comments are still there after a restart", async () => {
  const limited = { until: Date.now() + HOUR, agentId: "claude", message: { text: "go" } };
  fresh({ limited });
  comments.addComment("c", "a.ts", { sign: "+", text: "let a", number: 3 });
  const { id } = comments.commentsOf("c")[0];
  comments.patchComment("c", id, { words: "use const", editing: false });
  comments.addComment("c", "a.ts", { sign: "+", text: "let b", number: 4 });
  store.useStore.setState((s) => ({ comments: { ...s.comments, gone: s.comments.c } }));
  rust.saved = { state: null, chats: {} };
  await store.restore();
  store.patchThread("c", () => ({ title: "Now" }));
  comments.patchComment("c", id, { words: "use const here" });
  await store.flush();
  const { state } = rust.calls.findLast(([name, o]) => name === "save_state" && o.state)[1];
  rust.saved = { state: JSON.parse(state), chats: { c: [] } };
  store.useStore.setState({ comments: {}, threads: [] });
  await store.restore();
  assert.deepEqual(chat("c").limited, limited);
  assert.deepEqual(Object.keys(store.useStore.getState().comments), ["c"]);
  assert.deepEqual(comments.commentsOf("c").map((c) => c.words), ["use const here"], "ones that were never written are left out");
  runner.deleteThreads(["c"]);
  assert.deepEqual(store.useStore.getState().comments, {});
});
