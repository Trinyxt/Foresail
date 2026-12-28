import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, store, until } from "./app.mjs";

const [places, preview, catalog, pictures] = await Promise.all(["places", "preview", "catalog", "pictures"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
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

test("agents are ready going by the computer the folder is on", () => {
  fresh();
  useStore.setState({ found: { claude: "x", codex: null }, hosts: { "me@box:2222": { home: "/home/me", found: { claude: null, codex: "/usr/bin/codex" } } } });
  const { agents } = useStore.getState();
  const says = (id, path) => catalog.problemWith(agents.find((a) => a.id === id), catalog.readyAt(useStore.getState(), path));
  assert.deepEqual([says("claude"), says("codex"), says("claude", CWD), says("codex", CWD)], ["", "Not installed", "Not installed", ""]);
  assert.equal(catalog.problemWith({ ...agents[0], server: { url: "x" } }, catalog.readyAt(useStore.getState(), CWD)), "Only on this PC");
});

test("a chat on another computer sends its files there, and runs its commands in that shell", async () => {
  fresh({ cwd: CWD });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Ok."), exit());
  runner.send("c", "look at this", [{ name: "a.pdf", path: "C:\\mine\\a.pdf" }]);
  await until(idle);
  const [run] = starts();
  assert.equal(run.cwd, CWD);
  assert.match(run.input, /\/up\/a\.pdf/);
  assert.doesNotMatch(run.input, /mine/);
  assert.equal(chat("c").items[0].files[0].there, "/up/a.pdf");
  assert.ok(!rust.calls.some(([name]) => name === "snapshot"));
  rust.agent = ({ print, exit }) => (print("hi"), exit());
  runner.send("c", "!ls -la");
  await until(() => starts().some((s) => s.command === "sh"));
  assert.deepEqual(starts().find((s) => s.command === "sh").args, ["-c", "ls -la"]);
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
