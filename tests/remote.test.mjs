import assert from "node:assert/strict";
import test, { after } from "node:test";

process.env.VITE_RELAY = "http://relay.test";

/** Stands in for the relay: whatever the PC sends goes to `toPhone`. */
const relay = { pc: null, toPhone: [], dropped: [] };
globalThis.WebSocket = class {
  static OPEN = 1;
  readyState = 0;
  constructor(url, protocols) {
    Object.assign(this, { url, protocols });
    relay.pc = this;
    setTimeout(() => ((this.readyState = 1), this.onopen()));
  }
  send(data) {
    if (typeof data === "string") relay.dropped.push(data);
    else relay.toPhone.push([data[0], data.slice(1)]);
  }
  close() { this.readyState = 3; }
};

globalThis.FileReader = class {
  async readAsDataURL(blob) {
    this.result = `data:;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
    this.onload();
  }
};

const { server, answers, store, rust, chat, fresh, until, sleep, claudeSays } = await import("./app.mjs");
const [remote, wire] = await Promise.all(["remote", "wire"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
after(() => server.close());
await remote.connectRemote();
await remote.setRemote(true);
await until(() => remote.useRemote.getState().state === "connected");

const fromPhone = (slot, bytes) => relay.pc.onmessage({ data: Uint8Array.from([slot, ...bytes]).buffer });
const code = () => (remote.startInvite(), wire.readLink(remote.useRemote.getState().invite.link));
const answer = async (slot) => {
  await until(() => relay.toPhone.some(([s]) => s === slot));
  return relay.toPhone.splice(relay.toPhone.findIndex(([s]) => s === slot), 1)[0][1];
};
/** Says hello as a phone. */
async function join(slot, phone, known, name = "Phone") {
  const hello = await wire.phoneHello(phone, known);
  relay.pc.onmessage({ data: `came ${slot}` });
  fromPhone(slot, hello.send);
  const { key, channel } = await hello.finish(await answer(slot));
  const say = async (m) => fromPhone(slot, await channel.lock(m));
  const heard = [];
  const hear = async (what) => {
    for (;;) {
      heard.push(await channel.unlock(await answer(slot)));
      if (what(heard.at(-1))) return heard.at(-1);
    }
  };
  await say({ t: "hi", name });
  return { key, say, hear };
}
const refused = async (slot, phone, known) => {
  relay.dropped = [];
  relay.pc.onmessage({ data: `came ${slot}` });
  fromPhone(slot, (await wire.phoneHello(phone, known)).send);
  await until(() => relay.dropped.includes(`drop ${slot}`));
  assert.equal(relay.toPhone.length, 0);
};

test("a phone pairs once, talks to a chat and can be removed", async () => {
  fresh({ mode: "ask", items: [{ id: "k", kind: "thinking", text: "weighing it up" }], sessions: { claude: "kept-session" } });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Hello phone"), exit());
  const invite = code();
  await refused(3, invite.phone, { invite: wire.random(32) });
  const phone = await join(1, invite.phone, { invite: invite.key }, "iPhone");
  const list = await phone.hear((m) => m.t === "list");
  assert.deepEqual(list.chats.map((c) => c.id), ["c"]);
  assert.ok(!JSON.stringify(list).includes("C:/p"), "where files are stays on the PC");
  assert.equal(remote.useRemote.getState().invite, null);
  assert.ok(rust.calls.some(([n, a]) => n === "remote_save" && a.secret.includes("iPhone")));

  await phone.say({ t: "open", id: "c" });
  const opened = await phone.hear((m) => m.t === "chat");
  assert.equal(opened.set[0].text, "weighing it up");
  assert.deepEqual([opened.about.mode, opened.about.status], ["ask", "idle"]);
  assert.ok(!/C:\/p|kept-session/.test(JSON.stringify(opened)), "where it works and its session stay on the PC");
  await phone.say({ t: "send", n: "1", id: "c", text: "Hi" });
  await phone.say({ t: "send", n: "1", id: "c", text: "Hi" });
  await until(() => chat("c").items.some((i) => i.kind === "end"));
  assert.equal(chat("c").items.filter((i) => i.kind === "user").length, 1, "asking twice sends once");
  await phone.hear((m) => m.t === "chat" && m.set.some((i) => i.text === "Hello phone"));

  await phone.say({ t: "send", n: "2", id: "c", text: "!rm everything" });
  assert.match((await phone.hear((m) => m.n === "2")).error, /only work on the PC/);
  assert.ok(!rust.calls.some(([n]) => n === "shell_command"));

  await refused(2, invite.phone, { invite: invite.key });
  const back = await join(4, invite.phone, { key: phone.key });
  await back.hear((m) => m.t === "list");
  relay.dropped = [];
  await remote.removePhone(invite.phone);
  assert.deepEqual(relay.dropped.sort(), ["drop 1", "drop 4"]);
  await refused(1, invite.phone, { key: phone.key });
});

test("a phone sees what subagents do, and can stop one", async () => {
  fresh();
  rust.agent = ({ say }) => {
    say({ type: "assistant", message: { content: [{ type: "tool_use", id: "h", name: "Agent", input: { description: "Read it", prompt: "secret prompt" } }] } });
    say({ type: "system", subtype: "task_started", task_id: "t", tool_use_id: "h", task_type: "local_agent" });
    for (let n = 0; n < 40; n++) {
      say({ type: "assistant", parent_tool_use_id: "h", message: { content: [{ type: "tool_use", id: `x${n}`, name: "Bash", input: { command: `echo ${n}` } }] } });
      say({ type: "user", parent_tool_use_id: "h", message: { content: [{ type: "tool_result", tool_use_id: `x${n}`, content: "printed on the PC" }] } });
    }
  };
  const invite = code();
  const phone = await join(4, invite.phone, { invite: invite.key });
  await phone.say({ t: "open", id: "c" });
  await phone.say({ t: "send", n: "s1", id: "c", text: "go" });
  const seen = await phone.hear((m) => m.t === "chat" && m.set.some((i) => i.kind === "helper" && i.before === 10));
  const helper = seen.set.find((i) => i.kind === "helper");
  assert.deepEqual([helper.task, helper.state, helper.stoppable, helper.steps.length, helper.steps.at(-1).detail], ["Read it", "running", true, 30, "echo 39"]);
  assert.ok(!JSON.stringify(seen).includes("printed on the PC"), "what tools printed is only sent when it's opened");
  await phone.say({ t: "more", n: "m", id: "c", item: helper.steps.at(-1).id });
  assert.deepEqual((await phone.hear((m) => m.n === "m")).data, { detail: "echo 39", output: "printed on the PC" });
  assert.deepEqual(seen.about.helpers, { all: 1, working: 1 });
  const get = async (n, m) => (await phone.say({ n, id: "c", ...m }), (await phone.hear((h) => h.n === n)).data);
  const [row] = await get("l", { t: "helpers" });
  assert.deepEqual([row.id, row.task, row.state, row.stoppable, row.doing], ["h", "Read it", "running", true, "Run echo 39"]);
  const whole = await get("w", { t: "helper", item: "h", count: 500 });
  assert.deepEqual([whole.steps.length, whole.earlier, whole.prompt], [40, false, "secret prompt"], "all of it, once it's opened");
  assert.deepEqual((({ steps, earlier }) => [steps.length, earlier])(await get("p", { t: "helper", item: "h", count: 5 })), [5, true]);
  assert.deepEqual(await get("v", { t: "helper", item: "h", count: 500, have: whole.version }), { version: whole.version }, "not sent again while nothing changed");
  await phone.say({ t: "stopHelper", n: "s2", id: "c", item: "h" });
  assert.equal((await phone.hear((m) => m.t === "done" && m.n === "s2")).error, undefined);
  assert.ok(rust.calls.some(([name, o]) => name === "agent_write" && o.line.includes('"stop_task"')));
  await phone.say({ t: "stop", n: "s3", id: "c" });
  await phone.hear((m) => m.t === "done" && m.n === "s3");
  await phone.say({ t: "stopHelper", n: "s4", id: "c", item: "h" });
  assert.match((await phone.hear((m) => m.t === "done" && m.n === "s4")).error, /finished/);
});

test("a new chat uses the model picked on the phone", async () => {
  fresh({}, [{ id: "claude", name: "Claude", color: "#f00", driver: "claude", command: "claude", args: [], models: ["fast-1", "big-2"] }]);
  store.useStore.setState((s) => ({ found: { claude: "C:/claude.exe" }, projects: [{ id: "p", name: "Harbor", path: "C:/p" }], draft: { ...s.draft, projectId: "p", models: { claude: "big-2" } } }));
  rust.agent = ({ say, exit }) => (claudeSays(say, "Done"), exit());
  const invite = code();
  const phone = await join(1, invite.phone, { invite: invite.key });
  const { agents } = await phone.hear((m) => m.t === "models");
  assert.equal(agents.claude.usual, "big-2");
  assert.deepEqual(agents.claude.models.map((m) => m.id), ["", "fast-1", "big-2"]);
  const start = async (n, model) => {
    await phone.say({ t: "new", n, text: "Tidy", agentId: "claude", projectId: "p", ...(model !== undefined && { model }) });
    return phone.hear((m) => m.n === n);
  };
  assert.equal(chat((await start("1", "fast-1")).id).model, "fast-1");
  assert.equal(chat((await start("2")).id).model, "big-2", "a page from before this sends none");
  assert.match((await start("3", "made-up")).error, /isn't offered/);
  assert.equal(store.useStore.getState().draft.models.claude, "big-2", "the PC's own choice stays");
  await until(() => !rust.alive.size);
  await remote.removePhone(invite.phone);
  relay.toPhone = [];
});

/** A phone with a chat open, and `ask` for one request and its answer. */
async function paired(slot = 1) {
  relay.toPhone = [];
  const invite = code();
  const phone = await join(slot, invite.phone, { invite: invite.key });
  let n = 0;
  const ask = async (m) => {
    const mine = `q${++n}`;
    await phone.say({ n: mine, ...m });
    return phone.hear((h) => h.n === mine);
  };
  return { ...phone, ask, leave: async () => (await remote.removePhone(invite.phone), (relay.toPhone = [])) };
}

test("a phone can change, find, put away and delete a chat", async () => {
  fresh({ title: "Harbour lights", items: [{ id: "u", kind: "user", text: "Dim the lamp at dusk" }] }, [{ id: "claude", name: "Claude", color: "#f00", driver: "claude", command: "claude", args: [], models: ["fast-1"] }]);
  store.useStore.setState((s) => ({ found: { claude: "C:/claude.exe" }, folders: [{ id: "f", name: "Night work" }], threads: [{ ...s.threads[0], agentId: "claude", folder: "f" }, { ...s.threads[0], id: "kid", title: "Lamp colours", agentId: "claude", parentId: "c", items: [] }] }));
  const phone = await paired();
  const list = await phone.hear((m) => m.t === "list");
  assert.deepEqual([list.can, list.folders, list.chats.find((c) => c.id === "c").folder, list.chats.find((c) => c.id === "kid").parentId], [2, [{ id: "f", name: "Night work" }], "f", "c"]);

  const set = (to) => phone.ask({ t: "set", id: "c", to });
  assert.equal((await set({ title: " Dusk lamp ", mode: "edits", plan: true, pinned: true, model: "fast-1" })).error, undefined);
  const { title, mode, plan, pinned, model } = chat("c");
  assert.deepEqual([title, mode, plan, pinned, model], ["Dusk lamp", "edits", true, true, "fast-1"]);
  assert.match((await set({ mode: "anything" })).error, /no such permission/);
  assert.match((await set({ model: "made-up" })).error, /isn't offered/);
  assert.match((await set({ effort: "endless" })).error, /doesn't have that effort/);
  assert.match((await set({ title: "  " })).error, /needs a name/);
  assert.equal((await set({ cwd: "C:/elsewhere", sessions: {} })).error, undefined);
  assert.equal(chat("c").cwd, "C:/p", "nothing else can be changed");

  const { data } = await phone.ask({ t: "find", text: "lamp" });
  assert.deepEqual([data.chats.map((c) => c.id).sort(), data.hits.map((h) => [h.id, h.mine, h.text[1]])], [["c", "kid"], [["c", true, "lamp"]]]);
  await set({ settled: true });
  assert.deepEqual((await phone.ask({ t: "archived" })).data.map((c) => c.id).sort(), ["c", "kid"], "subchats go along");
  await phone.ask({ t: "delete", id: "c" });
  assert.deepEqual(store.useStore.getState().threads, []);
  assert.match((await phone.ask({ t: "changes", id: "c" })).error, /deleted/);
  await phone.leave();
});

test("a phone sees the changes and can commit them", async () => {
  fresh();
  const patch = "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n-old\n+new\n+more\n";
  let changed = [{ path: "a.ts", added: false, patch }, { path: "big.ts", added: true, patch: `@@ -0,0 +1 @@\n+${"x".repeat(200_000)}\n` }];
  answers.git_changes = () => changed;
  const phone = await paired();
  const { data } = await phone.ask({ t: "changes", id: "c" });
  assert.deepEqual(data.files.map((f) => [f.path, f.plus, f.minus, !!f.cut]), [["a.ts", 2, 1, false], ["big.ts", 1, 0, true]]);
  assert.match((await phone.ask({ t: "commit", id: "c", message: " " })).error, /what changed/);
  assert.equal((await phone.ask({ t: "commit", id: "c", message: "Newer" })).error, undefined);
  assert.ok(rust.calls.some(([n, a]) => n === "git_commit" && a.message === "Newer"));
  changed = [];
  assert.match((await phone.ask({ t: "commit", id: "c", message: "Again" })).error, /nothing to commit/);
  delete answers.git_changes;
  await phone.leave();
});

test("a file from a phone goes along with a message", async () => {
  fresh();
  answers.save_upload = ({ name }) => `C:/up/${name}`;
  rust.agent = ({ say, exit }) => (claudeSays(say, "Seen"), exit());
  const phone = await paired();
  const data = Buffer.from("name,count\nlamp,3\n").toString("base64");
  const half = 12;
  await phone.ask({ t: "file", key: "k", name: "../sneaky/list.csv", type: "text/csv", part: 0, of: 2, data: data.slice(0, half) });
  assert.match((await phone.ask({ t: "send", id: "c", text: "Read it", files: ["k"] })).error, /didn't make it/);
  assert.equal((await phone.ask({ t: "file", key: "k", name: "../sneaky/list.csv", type: "text/csv", part: 1, of: 2, data: data.slice(half) })).error, undefined);
  assert.equal((await phone.ask({ t: "send", id: "c", text: "Read it", files: ["k"] })).error, undefined);
  delete answers.save_upload;
  const saved = rust.calls.find(([n]) => n === "save_upload")[1];
  assert.deepEqual([saved.name, Buffer.from(saved.data, "base64").toString()], ["..-sneaky-list.csv", "name,count\nlamp,3\n"]);
  assert.equal(chat("c").items.find((i) => i.kind === "user").files.length, 1);
  assert.match((await phone.ask({ t: "file", key: "big", name: "a", type: "", part: 0, of: 5000, data: "" })).error, /too big/);
  await until(() => chat("c").items.some((i) => i.kind === "end") && chat("c").status === "idle");
  await sleep(30);
  await phone.leave();
});

test("a phone can clear what's queued, carry on and ask on the side", async () => {
  fresh({ queue: [{ text: "first" }, { text: "second" }] });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Fine"), exit());
  const phone = await paired();
  await phone.say({ t: "open", id: "c" });
  const seen = await phone.hear((m) => m.t === "chat");
  assert.deepEqual([seen.queued, seen.about.held], [["first", "second"], "queue"]);
  assert.match((await phone.ask({ t: "queue", id: "c", at: 0, text: "second", now: false })).error, /sent already/, "it moved since the phone looked");
  await phone.ask({ t: "queue", id: "c", at: 0, text: "first", now: false });
  assert.deepEqual(chat("c").queue.map((q) => q.text), ["second"]);
  await phone.ask({ t: "go", id: "c" });
  await until(() => chat("c").items.some((i) => i.kind === "end"));
  assert.equal(chat("c").items[0].text, "second");
  const window = store.useStore.getState().aside;
  await phone.ask({ t: "send", id: "c", text: "/btw why?" });
  assert.equal(chat("c").items.find((i) => i.kind === "aside").question, "why?");
  assert.equal(store.useStore.getState().aside, window, "the window on the PC stays as it is");
  const { data } = await phone.ask({ t: "commands", id: "c" });
  const names = data.map((c) => c.name);
  assert.ok(names.includes("goal") && names.includes("btw") && !names.includes("terminal") && !names.includes("diff"));
  await phone.leave();
});

test("a repeated or changed message ends the connection", async () => {
  const invite = code();
  const hello = await wire.phoneHello(invite.phone, { invite: invite.key });
  relay.pc.onmessage({ data: "came 1" });
  fromPhone(1, hello.send);
  const { channel } = await hello.finish(await answer(1));
  const hi = await channel.lock({ t: "hi", name: "Phone" });
  relay.dropped = [];
  fromPhone(1, hi);
  fromPhone(1, hi);
  await until(() => relay.dropped.includes("drop 1"));
  await remote.removePhone(invite.phone);
  relay.toPhone = [];
});

test("a code stops working when it's put away", async () => {
  const invite = code();
  remote.endInvite();
  await refused(1, invite.phone, { invite: invite.key });
  await remote.setRemote(false);
  await sleep(20);
  assert.equal(remote.useRemote.getState().state, "off");
});
