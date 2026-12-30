import assert from "node:assert/strict";
import { test } from "node:test";
import { answers, chat, fresh, rust, runner, server, store, until } from "./app.mjs";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 0);
const updates = await server.ssrLoadModule("/src/lib/updates.ts");
const { newChatIn } = await server.ssrLoadModule("/src/lib/folders.ts");
const { useStore } = store;
const later = (minutes) => Date.now() + minutes * 60_000;
let open = [];
Object.assign(document, { querySelectorAll: () => open });

test("only updates by itself when nothing would be lost", async () => {
  fresh();
  const asked = [];
  answers.update_relaunch = (o) => void asked.push(o);
  runner.unsent.set("c", { text: "half a thought" });
  useStore.setState({ update: { step: "ready", version: "9.0.0" }, view: { page: "thread", id: "c" }, sidebar: false });
  assert.ok(!updates.calm(later(1)), "just used");
  assert.ok(updates.calm(later(4)));
  const not = (change, back, why) => (change(), assert.ok(!updates.calm(later(20)), why), back(), assert.ok(updates.calm(later(20)), `${why}, then not`));
  const thread = (now, then) => [() => store.patchThread("c", () => now), () => store.patchThread("c", () => then)];
  not(...thread({ status: "working" }, { status: "idle" }), "working");
  not(...thread({ status: "waiting" }, { status: "idle" }), "waiting");
  not(...thread({ queue: [{ text: "next" }] }, { queue: [] }), "a message waits");
  const { items } = chat("c");
  not(...thread({ items: [{ id: "s", kind: "shell", state: "running" }] }, { items }), "a command runs");
  not(() => useStore.setState({ shells: { c: true } }), () => useStore.setState({ shells: {} }), "a terminal is open");
  not(() => useStore.setState({ settingsOpen: true }), () => useStore.setState({ settingsOpen: false }), "settings are open");
  not(() => useStore.setState({ windows: ["c"] }), () => useStore.setState({ windows: [] }), "a chat has its own window");
  not(() => (open = [{ scrollHeight: 3000, scrollTop: 100, clientHeight: 500 }]), () => (open = []), "reading further up");

  store.setSettings({ updateAway: false });
  await updates.updateQuietly(later(20));
  assert.equal(asked.length, 0);
  store.setSettings({ updateAway: true });
  await updates.updateQuietly(later(20));
  assert.deepEqual(asked, [{ quiet: true, page: { view: { page: "thread", id: "c" }, sidebar: false, panel: useStore.getState().panel, unsent: [["c", { text: "half a thought" }]] } }]);
});

test("comes back the way it was, and doesn't keep trying a version that won't install", async () => {
  const { page } = { page: { view: { page: "thread", id: "c" }, sidebar: false, panel: false, unsent: [["c", { text: "half a thought", files: [{ path: "C:/up/a.png" }] }]] } };
  const back = async (version) => {
    fresh();
    runner.unsent.clear();
    useStore.setState({ view: { page: "home" }, updated: null, update: { step: "ready", version: "9.0.0" } });
    answers.came_back = () => ({ version, quiet: true, page });
    await updates.comeBack();
    assert.equal(runner.unsent.get("c").text, "half a thought");
    assert.ok(store.unsentFiles.includes("C:/up/a.png"));
    await updates.settleIn();
    assert.deepEqual(useStore.getState().view, { page: "thread", id: "c" });
    assert.equal(rust.calls.at(-1)[0], "arrived");
  };
  const { version } = (await import("../package.json", { with: { type: "json" } })).default;
  await back(version);
  assert.equal(useStore.getState().updated, version);
  await back("9.0.0");
  assert.equal(useStore.getState().updated, null);
  const asked = [];
  answers.update_relaunch = (o) => void asked.push(o);
  assert.ok(updates.calm(later(20)));
  await updates.updateQuietly(later(20));
  assert.equal(asked.length, 0);
});

test("a new chat goes in the folder its button is on", async () => {
  fresh();
  const projectId = "p";
  useStore.setState({ projects: [{ id: "p", name: "Project", path: "C:/p" }] });
  useStore.setState((s) => ({ folders: [{ id: "own", name: "Project", projectId, closed: true }, { id: "ideas", name: "Ideas" }], threads: s.threads.map((t) => ({ ...t, folder: "ideas", projectId })), draft: { ...s.draft, projectId: null } }));
  const folder = (id) => useStore.getState().folders.find((f) => f.id === id);
  newChatIn(folder("own"));
  assert.deepEqual([useStore.getState().view, useStore.getState().draft.projectId, folder("own").closed], [{ page: "home" }, projectId, false]);
  store.setDraft({ projectId: null });
  newChatIn(folder("ideas"));
  assert.deepEqual([useStore.getState().view, useStore.getState().draft.projectId], [{ page: "home", folder: "ideas" }, projectId]);
  const [id] = await runner.startThreads("hello");
  assert.equal(chat(id).folder, "ideas");
  store.go({ page: "home" });
  const [other] = await runner.startThreads("hello");
  assert.equal(chat(other).folder, "own");
});

test("agents shrink a chat at the size that was chosen", async () => {
  const start = async (agentId, compactAt) => {
    fresh({ agentId });
    store.setSettings({ compactAt });
    rust.agent = ({ exit }) => exit();
    runner.send("c", "go");
    await until(() => rust.calls.some(([n]) => n === "agent_start") && !["working", "waiting"].includes(chat("c").status));
    return rust.calls.find(([n]) => n === "agent_start")[1];
  };
  assert.equal((await start("claude", 300_000)).env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, "333000");
  assert.equal((await start("claude", 0)).env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, undefined);
  assert.ok((await start("codex", 300_000)).args.join(" ").includes("-c model_auto_compact_token_limit=300000"));
  assert.ok(!(await start("codex", 0)).args.join(" ").includes("compact"));
  const { compactEnv } = await server.ssrLoadModule("/src/lib/providers.ts");
  store.setSettings({ compactAt: 300_000 });
  assert.deepEqual(compactEnv({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: "128000" }), { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "128000" }, "a model that holds less");
  store.setSettings({ compactAt: 0 });
  const { shortly } = await server.ssrLoadModule("/src/lib/usage.ts");
  assert.deepEqual([300_000, 1_000_000, 1_500_000, 123_456, 70_000].map(shortly), ["300k", "1M", "1.5M", "123456", "70k"]);
});
