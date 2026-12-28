import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, store, until } from "./app.mjs";

const [places, preview, catalog, pictures, hosts, workflows] = await Promise.all(["places", "preview", "catalog", "pictures", "hosts", "workflows"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
after(() => server.close());
const { useStore } = store;
const idle = () => !["working", "waiting"].includes(chat("c").status) && !runner.runOf("c");
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const CWD = "ssh://me@box:2222/home/me/app";

test("folders on other computers are told apart and named", () => {
  assert.deepEqual(places.placeOf(CWD), { host: "me@box:2222", folder: "/home/me/app" });
  assert.equal(places.placeOf("C:/code/app"), undefined);
  assert.deepEqual([places.placeName(CWD), places.insideOf(CWD), places.insideOf("C:/x")], ["/home/me/app on me@box:2222", "/home/me/app", "C:/x"]);
  assert.equal(pictures.pictureFile("out/a.png", CWD), `${CWD}/out/a.png`);
  assert.equal(pictures.pictureFile("/tmp/a.png", CWD), "ssh://me@box:2222/tmp/a.png");
  assert.equal(pictures.pictureFile("C:/mine/a.png", CWD), null);
});

test("agents work on another computer from this one, if they take the app's tools", () => {
  fresh();
  useStore.setState({ found: { claude: "x", codex: null }, hosts: { "me@box:2222": { home: "/home/me", found: { claude: null, codex: "/usr/bin/codex" } } } });
  const { agents } = useStore.getState();
  const says = (id, path) => catalog.problemWith(agents.find((a) => a.id === id), catalog.readyAt(useStore.getState(), path));
  assert.deepEqual([says("claude"), says("codex"), says("claude", CWD), says("codex", CWD), says("gemini", CWD)], ["", "Not installed", "", "Not installed", "Can't work over SSH"]);
});

test("a chat on another computer keeps its agent here, sends its files there, and runs its commands in that shell", async () => {
  fresh({ cwd: CWD });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Ok."), exit());
  runner.send("c", "look at this", [{ name: "a.pdf", path: "C:\\mine\\a.pdf" }]);
  await until(idle);
  const [run] = starts();
  assert.deepEqual([run.cwd, run.onPc, run.bridge.length > 31], [CWD, true, true]);
  // None of Claude's own tools for files and commands, which would be about this PC.
  assert.ok(!run.args[run.args.indexOf("--tools") + 1].split(",").some((t) => /^(Bash|PowerShell|Read|Edit|Write|Glob|Grep|NotebookEdit|Monitor)$/.test(t)));
  assert.match(run.args[run.args.indexOf("--append-system-prompt") + 1], /on another computer, me@box:2222, in \/home\/me\/app/);
  assert.match(run.input, /\/up\/a\.pdf/);
  assert.doesNotMatch(run.input, /mine/);
  assert.equal(chat("c").items[0].files[0].there, "/up/a.pdf");
  assert.ok(!rust.calls.some(([name]) => name === "snapshot"));
  rust.agent = ({ print, exit }) => (print("hi"), exit());
  runner.send("c", "!ls -la");
  await until(() => starts().some((s) => s.command === "sh"));
  const shell = starts().find((s) => s.command === "sh");
  assert.deepEqual([shell.args, shell.onPc], [["-c", "ls -la"], undefined]);
});

test("finds the pages a project serves", () => {
  const { pagesIn, localPage } = preview;
  assert.deepEqual(pagesIn("  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\n  Network: http://192.168.1.4:5173/"), ["http://localhost:5173/"]);
  assert.deepEqual(pagesIn("Listening on http://0.0.0.0:8000. And (http://127.0.0.1:9000/a?b=c)"), ["http://127.0.0.1:9000/a?b=c", "http://localhost:8000/"]);
  assert.deepEqual(pagesIn("see https://example.com and http://localhost.evil.com:80/"), []);
  assert.deepEqual(["3000", "localhost:80/x", "http://localhost:3000@evil.com", "example.com", "javascript:alert(1)", "file:///c:/x", ""].map(localPage), ["http://localhost:3000/", "http://localhost/x", undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual([preview.portOf("http://localhost/"), preview.portOf("https://localhost/"), preview.portOf("http://localhost:81/")], [80, 443, 81]);
  const bytes = (t) => new TextEncoder().encode(t);
  useStore.setState({ served: {} });
  // An address that comes in two pieces counts once it's whole.
  preview.hearTerminal("c", bytes("ready at http://localhost:51"));
  assert.deepEqual(useStore.getState().served, {});
  preview.hearTerminal("c", bytes("73/\r\n"));
  assert.deepEqual(useStore.getState().served.c, ["http://localhost:5173/"]);
});

test("a key is remembered for its computer only once it has worked", async () => {
  fresh();
  store.setSettings({ sshKeys: { box: "C:/old" } });
  const used = () => rust.calls.filter(([n]) => n === "ssh_use_key").map(([, o]) => [o.host, o.key]);
  rust.ssh = () => Promise.reject("box didn't let this PC in.");
  await assert.rejects(hosts.connectWith("box", "C:/new"));
  assert.deepEqual([useStore.getState().settings.sshKeys, used()], [{ box: "C:/old" }, [["box", "C:/new"], ["box", "C:/old"]]]);
  rust.ssh = () => ({ home: "/home/me", found: {} });
  await hosts.connectWith("box", "C:/new");
  await hosts.connectWith("two", "C:/second");
  assert.deepEqual(useStore.getState().settings.sshKeys, { box: "C:/new", two: "C:/second" });
  await hosts.connectWith("box", "");
  assert.deepEqual([useStore.getState().settings.sshKeys, used().at(-1)], [{ two: "C:/second" }, ["box", null]]);
  store.setSettings({ sshKeys: {} });
});

test("a question from ssh isn't taken for a connection", async () => {
  fresh();
  useStore.setState({ hosts: {} });
  store.setSettings({ sshKeys: { box: "C:/old" }, sshHosts: undefined });
  rust.ssh = () => ({ asks: { kind: "password", question: "me@box's password:" }, home: "", found: {} });
  assert.equal((await hosts.connectWith("box", "C:/new")).asks.kind, "password");
  assert.deepEqual([useStore.getState().settings.sshKeys, useStore.getState().hosts], [{ box: "C:/old" }, {}]);
  assert.deepEqual(rust.calls.filter(([n]) => n === "ssh_use_key").map(([, o]) => o.key), ["C:/new", "C:/old"]);
  await assert.rejects(hosts.checkHost("box"), /needs you to sign in/);
});

test("computers are kept in a list, starting with those that already have folders", async () => {
  fresh();
  useStore.setState({ projects: [{ id: "p", name: "app", path: CWD }, { id: "q", name: "b", path: "ssh://box/b" }, { id: "r", name: "b2", path: "ssh://box/b2" }] });
  store.setSettings({ sshKeys: { box: "C:/k" }, sshHosts: undefined });
  await hosts.giveKeys();
  assert.deepEqual(useStore.getState().settings.sshHosts.map((h) => h.host), ["me@box:2222", "box"]);
  assert.deepEqual(rust.calls.find(([n]) => n === "ssh_recall")[1].hosts, ["me@box:2222", "box"]);
  hosts.keepHost("box", " Build ");
  hosts.keepHost("box");
  assert.deepEqual([hosts.nameOf("box"), hosts.nameOf("me@box:2222"), hosts.nameOf("x")], ["Build", "me@box:2222", "x"]);
  store.setDraft({ projectId: "q" });
  await hosts.dropHost("box");
  const { settings, draft, projects } = useStore.getState();
  assert.deepEqual([settings.sshHosts.length, settings.sshKeys, draft.projectId, projects.length], [1, {}, null, 3]);
  assert.ok(rust.calls.some(([n, o]) => n === "ssh_forget" && o.host === "box"));
  await hosts.dropHost("me@box:2222");
  await hosts.giveKeys();
  assert.deepEqual(useStore.getState().settings.sshHosts, []);
});

test("addresses are read the way people write them", () => {
  const { readAddress } = hosts;
  assert.deepEqual(readAddress(" me@box "), { host: "me@box", port: undefined, key: undefined });
  assert.deepEqual(readAddress("me@box:2222"), { host: "me@box", port: "2222", key: undefined });
  assert.deepEqual(readAddress('ssh -p 2222 -i "C:/my keys/k" me@box'), { host: "me@box", port: "2222", key: "C:/my keys/k" });
  assert.deepEqual(readAddress("ssh -l me -p2222 box"), { host: "me@box", port: "2222", key: undefined });
  for (const bad of ["", "ssh", "ssh -J jump box", "ssh -oProxyCommand=x box", "box ls", "ssh -p"]) assert.equal(readAddress(bad), undefined, bad);
});

test("a started chat moves to another computer, and the agent there is told the conversation", async () => {
  fresh({ cwd: "C:/code/app", projectId: "here" });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Blue it is."), exit());
  runner.send("c", "make it blue", [{ name: "a.pdf", path: "C:\\mine\\a.pdf" }]);
  await until(idle);
  assert.ok(Object.keys(chat("c").sessions).length);
  const project = hosts.placeAt("me@box:2222", "/home/me/app/");
  assert.equal(project.path, CWD);
  useStore.setState({ previews: { c: { tab: "page" }, d: {} }, served: { c: ["x"] } });
  store.patchThread("c", () => ({ status: "working" }));
  await assert.rejects(workflows.moveChat("c", project), /Wait until the agent is done/);
  assert.equal(chat("c").cwd, "C:/code/app");
  store.patchThread("c", () => ({ status: "idle" }));
  const before = useStore.getState().draft;
  await workflows.moveChat("c", project);
  const moved = chat("c");
  assert.deepEqual([moved.cwd, moved.projectId, moved.sessions, useStore.getState().folders.find((f) => f.id === moved.folder).projectId], [CWD, project.id, {}, project.id]);
  assert.deepEqual([useStore.getState().draft, useStore.getState().previews, useStore.getState().served], [before, { d: {} }, {}]);
  runner.send("c", "now green");
  await until(idle);
  const run = starts().at(-1);
  assert.equal(run.cwd, CWD);
  assert.ok(!run.args.includes("--resume"));
  assert.match(run.input, /make it blue[^]*Blue it is[^]*moved from C:\/code\/app to \/home\/me\/app on me@box:2222[^]*now green/);
  // And back to this PC, where files that were sent over are read from here again.
  runner.send("c", "see this", [{ name: "b.pdf", path: "C:\\mine\\b.pdf" }]);
  await until(idle);
  assert.ok(chat("c").items.some((i) => i.files?.[0]?.there));
  await workflows.moveChat("c", { id: "here", name: "app", path: "C:/code/app" });
  assert.ok(chat("c").cwd === "C:/code/app" && !chat("c").items.some((i) => i.files?.some((f) => f.there)));
});
