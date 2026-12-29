import assert from "node:assert/strict";
import { after, test } from "node:test";
import { answers, chat, claudeSays, fresh, runner, rust, server, store, until } from "./app.mjs";

after(() => server.close());
const [spaces, versions, keys] = await Promise.all(["spaces", "versions", "keys"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));

const idle = (id = "c") => !["working", "waiting"].includes(chat(id).status);
const starts = (command) => rust.calls.filter(([n, o]) => n === "agent_start" && (!command || o.command === command)).map(([, o]) => o);
const after_ = (args, flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
const USUAL = store.useStore.getState().agents;
const CODEX = { id: "gpt", name: "Codex", color: "#000", driver: "codex", command: "codex", args: [], models: [] };

/** Two projects, a workspace of both, and a snapshot for each folder. */
function setUp(thread, { app, web, both } = {}, agents = USUAL) {
  fresh({ projectId: "s", cwd: "C:/app", ...thread }, agents);
  store.setSettings({ checkFixes: 1, notes: false });
  store.useStore.setState({ projects: [{ id: "s", name: "shop", path: "C:/app", folders: ["app", "web"], ...both }, { id: "app", name: "app", path: "C:/app", ...app }, { id: "web", name: "web", path: "D:/web", ...web }], folders: [] });
  answers.snapshot = ({ cwd }) => ({ root: cwd, id: String(rust.snapshots.push(Object.fromEntries(Object.entries(rust.files).filter(([f]) => f.startsWith(`${cwd}/`)).map(([f, v]) => [f.slice(cwd.length + 1), v]))) - 1) });
  answers.git_repo = ({ cwd }) => ({ branch: "main", has_commits: true, root: cwd, inside: "" });
  answers.git_worktree = ({ cwd, name }) => ({ path: `E:/copies/${cwd.split("/").pop()}/${name}`, branch: `foresail/${name}` });
}
const says = (o) => (claudeSays(o.say, "Done"), o.exit());

test("every agent is given all the folders", async () => {
  setUp();
  rust.agent = says;
  runner.send("c", "Go");
  await until(() => starts().length && idle());
  const [claude] = starts();
  assert.equal(claude.cwd, "C:/app");
  assert.deepEqual(after_(claude.args, "--add-dir"), ["D:/web"]);
  assert.match(after_(claude.args, "--append-system-prompt")[0], /- app: C:\/app \(you start here\)\n- web: D:\/web/);

  setUp({ agentId: "gpt", mode: "edits" }, {}, [CODEX]);
  let n = 0;
  rust.agent = ({ say, exit }) => (say({ type: "thread.started", thread_id: "x" }), say({ type: "item.completed", item: { id: `i${n++}`, type: "agent_message", text: "ok" } }), say({ type: "turn.completed", usage: {} }), exit());
  runner.send("c", "Go");
  await until(() => starts().length && idle());
  // It has to come before "resume", which doesn't take it.
  assert.deepEqual(starts()[0].args.slice(0, 3), ["exec", "--add-dir", "D:/web"]);
  assert.match(starts()[0].input, /^This chat works in 2 project folders/m);
  runner.send("c", "More");
  await until(() => idle() && starts().length === 2);
  assert.deepEqual(starts()[1].args.slice(0, 5), ["exec", "--add-dir", "D:/web", "resume", "x"]);
  assert.equal(starts()[1].input, "More");
  // One more folder, and it hears about it once.
  store.useStore.setState((s) => ({ projects: [...s.projects, { id: "api", name: "api", path: "D:/api" }] }));
  spaces.saveSpace("s", "shop", ["app", "web", "api"]);
  runner.send("c", "And");
  await until(() => idle() && starts().length === 3);
  assert.match(starts()[2].input, /^The folders have changed\. [\s\S]*- api: D:\/api[\s\S]*And$/);
});

test("a project by itself works as before", async () => {
  setUp({ projectId: "app" });
  rust.agent = says;
  runner.send("c", "Go");
  await until(() => starts().length && idle());
  assert.ok(!starts()[0].args.includes("--add-dir"));
  assert.ok(!/project folders/.test(starts()[0].args.join(" ")));
});

test("changes in every folder can be undone, and only the checks of folders that changed run", async () => {
  setUp({}, { app: { checks: "test app" }, web: { checks: "test web" } });
  let tries = 0;
  rust.agent = (o) => {
    if (o.command === "checks") return o.exit(tries++ ? 0 : 1);
    rust.files["D:/web/index.html"] = String(tries);
    says(o);
  };
  runner.send("c", "Change the page");
  await until(() => starts().length && idle());
  assert.deepEqual(starts("checks").map((o) => [o.args[0], o.cwd]), [["test web", "D:/web"], ["test web", "D:/web"]]);
  assert.match(starts("claude")[1].input, /checks in D:\/web after your changes/);
  const saves = chat("c").items[0].saves;
  assert.deepEqual(saves.map((s) => [s.root, s.before === s.after, !!s.after]), [["C:/app", false, true], ["D:/web", false, true]]);
  assert.ok(chat("c").items.filter((i) => i.kind === "shell").every((i) => i.where === "D:/web"));

  const undo = await server.ssrLoadModule("/src/lib/undo.ts");
  answers.undo_apply = ({ turns, picks }) => ({ turns, done: picks.map((p) => p.path), failed: [] });
  await undo.applyUndo("c", chat("c").items[0].id, [{ root: "C:/app", path: "a.ts", now: "" }, { root: "D:/web", path: "index.html", now: "" }]);
  const done = chat("c").items.at(-1);
  assert.deepEqual([done.kind, done.files], ["undo", ["a.ts", "D:/web/index.html"]]);
  assert.deepEqual(rust.calls.filter(([n]) => n === "undo_apply").map(([, a]) => [...new Set(a.turns.map((t) => t.root))]), [["C:/app"], ["D:/web"]]);
});

test("a separate copy has one of each folder, and one for two folders of the same repository", async () => {
  setUp();
  const project = (id) => store.useStore.getState().projects.find((p) => p.id === id);
  const at = await spaces.settle(project("s"), "job", true);
  assert.deepEqual(at.parts, [{ projectId: "app", path: "E:/copies/app/job", branch: "foresail/job" }, { projectId: "web", path: "E:/copies/web/job-2", branch: "foresail/job-2" }]);
  assert.equal(at.cwd, "E:/copies/app/job");

  answers.git_repo = ({ cwd }) => ({ branch: "main", has_commits: true, root: "C:/mono", inside: cwd === "C:/app" ? "packages/app/" : "web/" });
  answers.git_worktree = ({ name }) => ({ path: `E:\\copies\\${name}\\packages\\app`, branch: `foresail/${name}` });
  assert.deepEqual((await spaces.settle(project("s"), "job", true)).parts.map((p) => p.path), ["E:\\copies\\job\\packages\\app", "E:\\copies\\job\\web"]);

  // One that git doesn't keep track of is shared.
  setUp();
  answers.git_repo = ({ cwd }) => (cwd === "C:/app" ? { branch: "main", has_commits: true, root: cwd, inside: "" } : null);
  const some = await spaces.settle(project("s"), "job", true);
  assert.deepEqual(some.parts.map((p) => p.path), ["E:/copies/app/job", "D:/web"]);
  assert.deepEqual(await spaces.settle(project("s"), "job", false), { cwd: "C:/app", branch: "main" });
  assert.deepEqual(await spaces.settle(project("app"), "job", true), { cwd: "E:/copies/app/job", branch: "foresail/job" });
});

test("a version is kept in every folder, or in none", async () => {
  const parts = [{ projectId: "app", path: "E:/a", branch: "foresail/x" }, { projectId: "web", path: "E:/w", branch: "foresail/x-2" }];
  setUp({ cwd: "E:/a", parts });
  assert.ok(versions.hasCopy(chat("c"), store.useStore.getState().projects));
  answers.version_changes = ({ copy }) => [{ path: copy === "E:/a" ? "a.ts" : "w.ts", added: false, patch: "" }];
  let clash = true;
  answers.keep_version = ({ copy }) => (clash && copy === "E:/w" ? { files: [], already: false, conflicts: ["w.ts"] } : { files: [copy === "E:/a" ? "a.ts" : "w.ts"], already: false, conflicts: [] });
  await assert.rejects(versions.keepVersion("c", []), /Nothing was changed, because web has different edits.*web\/w\.ts/);
  const kept = () => rust.calls.filter(([n]) => n === "keep_version").map(([, a]) => [a.copy, a.project, a.dry]);
  assert.ok(kept().every(([, , dry]) => dry));
  clash = false;
  rust.calls = [];
  assert.deepEqual(await versions.keepVersion("c", []), ["a.ts", "D:/web/w.ts"]);
  assert.deepEqual(kept().filter(([, , dry]) => !dry), [["E:/a", "C:/app", false], ["E:/w", "D:/web", false]]);
  assert.deepEqual(chat("c").items.at(-1).saves.map((s) => s.root), ["C:/app", "D:/web"]);
});

test("keys come from the workspace and its projects, the closest one first", () => {
  setUp({}, { app: { keys: ["A", "B"] }, web: { keys: ["B", "C"] }, both: { keys: ["C"] } });
  store.setSettings({ keys: ["A", "D"] });
  assert.deepEqual(Object.fromEntries(keys.keysFor(chat("c")).map((k) => [k.name, k.id])), { D: "keys", A: "keys-app", B: "keys-app", C: "keys-s" });
  assert.equal(keys.keysFor(chat("c")).length, 4);
  store.setSettings({ keys: [] });
});

test("removing a workspace keeps its chats, in the folder they started in", async () => {
  setUp();
  store.setDraft({ projectId: "s" });
  await spaces.removeSpace("s");
  assert.deepEqual([chat("c").projectId, store.useStore.getState().draft.projectId, store.useStore.getState().projects.length], ["app", "app", 2]);
  assert.deepEqual(spaces.othersOf(chat("c")), []);
});

test("a workspace is in the sidebar before it has chats, under the same name", async () => {
  setUp({ projectId: "app" });
  const { layoutSidebar, renameFolder } = await server.ssrLoadModule("/src/lib/folders.ts");
  const { id } = spaces.saveSpace(undefined, "Tides", ["app", "web"]);
  store.folderFor("web");
  const state = () => store.useStore.getState();
  const rows = () => layoutSidebar(state().threads, state().folders).entries.flatMap((e) => (e.kind === "folder" ? [e.folder.name] : []));
  assert.deepEqual(rows(), ["Tides"]);
  renameFolder(state().folders.find((f) => f.projectId === id), "Sea");
  assert.equal(state().projects.find((p) => p.id === id).name, "Sea");
  spaces.saveSpace(id, "Shore", ["app", "web"]);
  assert.deepEqual(rows(), ["Shore"]);
  await spaces.removeSpace(id);
  assert.deepEqual(rows(), []);
});

test("an old chat that's moved to a workspace keeps its conversation and gets the folders", async () => {
  setUp({ projectId: "app", agentId: "gpt" }, {}, [CODEX]);
  const { moveToFolder, newFolder } = await server.ssrLoadModule("/src/lib/folders.ts");
  rust.agent = ({ say, exit }) => (say({ type: "thread.started", thread_id: "x" }), say({ type: "item.completed", item: { id: "i", type: "agent_message", text: "ok" } }), say({ type: "turn.completed", usage: {} }), exit());
  runner.send("c", "Go");
  await until(() => starts().length && idle());
  const before = chat("c");
  const folder = store.folderFor("s");
  moveToFolder("c", folder);
  assert.deepEqual([chat("c").items, chat("c").sessions, chat("c").cwd, chat("c").projectId], [before.items, before.sessions, "C:/app", "s"]);
  runner.send("c", "More");
  await until(() => starts().length === 2 && idle());
  assert.ok(starts()[1].args.includes("resume") && starts()[1].args.includes("x"));
  assert.match(starts()[1].input, /^The folders have changed[\s\S]*- web: D:\/web[\s\S]*More$/);
  moveToFolder("c", undefined);
  assert.equal(chat("c").projectId, "app");
  runner.send("c", "Again");
  await until(() => starts().length === 3 && idle());
  assert.match(starts()[2].input, /^This chat only works in C:\/app now/);

  // One in a copy of its own keeps that, and one without a project keeps its place.
  setUp({ projectId: "app", cwd: "E:/a", branch: "foresail/x" });
  moveToFolder("c", store.folderFor("s"));
  assert.deepEqual(chat("c").parts, [{ projectId: "app", path: "E:/a", branch: "foresail/x" }, { projectId: "web", path: "D:/web" }]);
  assert.ok(versions.hasCopy(chat("c"), store.useStore.getState().projects));
  newFolder("c");
  assert.deepEqual([chat("c").projectId, chat("c").parts, chat("c").branch], ["app", undefined, "foresail/x"]);
  setUp({ projectId: "", cwd: "C:/chats/1" });
  moveToFolder("c", store.folderFor("s"));
  assert.deepEqual(spaces.partsOf(chat("c")).map((p) => p.path), ["C:/chats/1", "C:/app", "D:/web"]);

  // It can't reach folders on another computer.
  setUp({ projectId: "far", cwd: "ssh://box/srv" });
  moveToFolder("c", store.folderFor("s"));
  assert.equal(chat("c").projectId, "far");
});

test("folders can live inside a workspace and move back out", async () => {
  setUp({ projectId: "app" });
  const { layoutSidebar, moveFolderTo, deleteFolder } = await server.ssrLoadModule("/src/lib/folders.ts");
  const spaceFolder = store.folderFor("s");
  store.useStore.setState((s) => ({ folders: [...s.folders, { id: "f1", name: "Notes" }] }));
  store.patchThread("c", () => ({ folder: "f1" }));
  moveFolderTo("f1", spaceFolder);
  const state = () => store.useStore.getState();
  const entries = () => layoutSidebar(state().threads, state().folders).entries;
  assert.deepEqual(
    entries().map((e) => (e.kind === "folder" ? `folder:${e.folder.name}@${e.depth}` : e.kind === "thread" ? `thread:${e.depth}` : e.kind)),
    ["folder:shop@0", "folder:Notes@1", "thread:2", "label"],
  );
  // Deleting the workspace folder brings nested folders back to top level.
  deleteFolder(spaceFolder);
  assert.equal(state().folders.find((f) => f.id === "f1").parentId, undefined);
});

test("chats in a folder that's moved into a workspace join it, and leave with it", async () => {
  setUp({ projectId: "app" });
  const { dropFolder, layoutSidebar, moveFolderTo, moveToFolder } = await server.ssrLoadModule("/src/lib/folders.ts");
  const state = () => store.useStore.getState();
  store.useStore.setState({ folders: [] });
  const space = store.folderFor("s");
  const own = store.folderFor("app");
  store.patchThread("c", () => ({ folder: own }));
  dropFolder(own, space);
  assert.equal(chat("c").projectId, "s");
  // Moving it around inside the workspace changes nothing.
  moveToFolder("c", space);
  moveToFolder("c", own);
  assert.equal(chat("c").projectId, "s");
  // A new chat in only that project isn't part of the workspace, so it gets another folder.
  assert.notEqual(store.folderFor("app"), own);
  moveFolderTo(own, undefined);
  assert.equal(chat("c").projectId, "app");

  // Beside one that's inside means inside too.
  store.useStore.setState((s) => ({ folders: [...s.folders, { id: "a", name: "a" }, { id: "b", name: "b" }] }));
  const rows = () => layoutSidebar(state().threads, state().folders).entries.flatMap((e) => (e.kind === "folder" ? [`${e.folder.name}@${e.depth}`] : []));
  dropFolder("a", space);
  dropFolder("b", "a");
  assert.deepEqual(rows().filter((r) => /^[ab]@/.test(r)), ["b@1", "a@1"]);
  dropFolder(space, "a");
  assert.equal(state().folders.find((f) => f.id === space).parentId, undefined);
  await spaces.removeSpace("s");
  assert.deepEqual(rows().filter((r) => /^[ab]@/.test(r)), ["b@0", "a@0"]);
});
