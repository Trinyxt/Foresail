// Putting folders online and keeping them in step, with real Git, folders standing in for GitHub, and a stand-in for gh.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { answers, fresh, rust, server } from "./app.mjs";

const hub = await server.ssrLoadModule("/src/lib/hub.ts");
const base = mkdtempSync(join(tmpdir(), "foresail-hub-"));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
/** Nothing of the person's own setup, and nothing that could reach the network. */
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, "config"), GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: base, GIT_ALLOW_PROTOCOL: "file" };
writeFileSync(env.GIT_CONFIG_GLOBAL, "[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
const put = (folder, files) => Object.entries(files).forEach(([f, text]) => (mkdirSync(join(folder, f, ".."), { recursive: true }), writeFileSync(join(folder, f), text)));
const folder = (name, files = {}) => (mkdirSync(join(base, name), { recursive: true }), put(join(base, name), files), join(base, name));
const me = (at) => (git(at, "config", "user.name", "Ada"), git(at, "config", "user.email", "ada@example.com"), at);

answers.git_ignore = ({ root, lines }) => appendFileSync(join(root, ".gitignore"), lines.map((l) => `${l}\n`).join(""));
const owner = { me: "ada", id: 7, groups: [] };
const made = [];
function start({ gh } = {}) {
  fresh();
  made.length = 0;
  rust.agent = (o) => {
    if (o.command === "gh") {
      const fail = gh?.(o.args);
      if (fail) return o.print(fail), o.exit(1);
      const at = join(base, `${o.args[2].replace("/", "-")}.git`);
      made.push(o.args);
      git(base, "init", "-q", "--bare", "-b", "main", at);
      git(o.args[o.args.indexOf("--source") + 1], "remote", "add", "origin", at);
      return o.say(`https://github.com/${o.args[2]}`), o.exit(0);
    }
    const child = spawn(o.command, o.args, { cwd: o.cwd, env: { ...env, ...o.env } });
    let [out, err] = ["", ""];
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (out.split("\n").filter(Boolean).forEach((l) => o.say(l)), err.split("\n").filter(Boolean).forEach((l) => o.print(l)), o.exit(code)));
  };
}
const publish = (at, more = {}) => hub.putOnGitHub(at, { owner, to: "ada", name: "harbour", hidden: true, ...more });

test("a plain folder goes online in one go, without what tools downloaded", async () => {
  start();
  const at = folder("plain", { "a.txt": "a", "app/node_modules/x/i.js": "x", "app/b.txt": "b" });
  assert.deepEqual(await publish(at), { url: "https://github.com/ada/harbour" });
  assert.deepEqual(made[0].slice(0, 4), ["repo", "create", "ada/harbour", "--private"]);
  assert.deepEqual(git(join(base, "ada-harbour.git"), "ls-tree", "-r", "--name-only", "main").split("\n"), [".gitignore", "a.txt", "app/b.txt"]);
  assert.equal(git(at, "log", "-1", "--format=%an %ae"), "ada 7+ada@users.noreply.github.com", "nobody's real address");
  assert.deepEqual((({ remote, published, ahead, behind }) => [remote, published, ahead, behind])(await hub.standingOf(at)), ["origin", true, 0, 0]);
});

test("files that look private are asked about before anything leaves", async () => {
  start();
  const files = { "a.txt": "a", ".env": "KEY=1", ".env.example": "KEY=", "keys/[old] box.pem": "k" };
  const at = folder("private", files);
  assert.deepEqual(await publish(at, { name: "one" }), { secrets: [".env", "keys/[old] box.pem"], committed: false });
  assert.equal(made.length, 0);
  assert.equal((await hub.standingOf(at)).commits, false, "and nothing's committed");
  git(at, "add", "-A");
  await publish(at, { name: "one", secrets: "out" });
  assert.deepEqual(git(join(base, "ada-one.git"), "ls-tree", "-r", "--name-only", "main").split("\n"), [".env.example", ".gitignore", "a.txt"]);
  assert.equal(readFileSync(join(at, ".env"), "utf8"), "KEY=1", "they stay on the PC");
  assert.equal(git(at, "status", "--porcelain"), "", "and stay out of the next commit");

  const old = folder("committed", files);
  git(old, "init", "-q"), me(old), git(old, "add", "-A"), git(old, "commit", "-qm", "All of it");
  put(old, { "a.txt": "changed" });
  assert.equal((await publish(old, { name: "two" })).committed, true);
  await publish(old, { name: "two", secrets: "in", hidden: false });
  assert.equal(made[1][3], "--public");
  assert.equal(git(join(base, "ada-two.git"), "show", "main:a.txt"), "a", "changes that aren't committed stay here");
  assert.match(git(old, "status", "--porcelain"), /a\.txt/);
});

test("trouble on the way is said plainly, and trying again carries on", async () => {
  let fail = "GraphQL: Name already exists on this account (createRepository)";
  start({ gh: () => fail });
  const at = folder("again", { "a.txt": "a" });
  await assert.rejects(publish(at, { name: "again" }), /ada already has a repository called again/);
  fail = undefined;
  assert.ok((await publish(at, { name: "again2" })).url);
  assert.equal(git(at, "rev-list", "--count", "HEAD"), "1", "committed only once");
  await assert.rejects(publish(folder("empty")), /nothing in this folder/);
  await assert.rejects(publish("D:\\"), /whole drive/);
  await assert.rejects(publish("ssh://box/home/me/app"), /on this PC/);
});

test("pushing and pulling, with someone else working on it too", async () => {
  start();
  const at = folder("mine", { "a.txt": "one\n", "b.txt": "b\n" });
  await publish(at, { name: "shared" });
  const theirs = join(base, "theirs");
  git(base, "clone", "-q", join(base, "ada-shared.git"), theirs), me(theirs);
  const commit = (where, files) => (put(where, files), git(where, "add", "-A"), git(where, "commit", "-qm", "x"));
  const counts = async () => (({ ahead, behind }) => [ahead, behind])(await hub.standingOf(at));

  commit(at, { "a.txt": "two\n" });
  assert.deepEqual(await counts(), [1, 0]);
  await hub.push(at);
  assert.deepEqual(await counts(), [0, 0]);

  git(theirs, "pull", "-q"), commit(theirs, { "b.txt": "theirs\n" }), git(theirs, "push", "-q");
  await hub.lookOnline(at, true);
  assert.deepEqual(await counts(), [0, 1]);
  put(at, { "b.txt": "not committed\n" });
  await assert.rejects(hub.pull(at), /write over changes you haven't committed/);
  assert.equal(readFileSync(join(at, "b.txt"), "utf8"), "not committed\n");
  git(at, "checkout", "-q", "b.txt");
  assert.equal(await hub.pull(at), "done");
  assert.equal(readFileSync(join(at, "b.txt"), "utf8"), "theirs\n");

  // Both sides, in different files.
  commit(theirs, { "c.txt": "c\n" }), git(theirs, "push", "-q");
  commit(at, { "a.txt": "three\n" });
  await assert.rejects(hub.push(at), /Pull first/);
  put(at, { "a.txt": "four\n" });
  await assert.rejects(hub.pull(at), /Commit your changes first/);
  git(at, "checkout", "-q", "a.txt");
  assert.equal(await hub.pull(at), "done");
  assert.ok(existsSync(join(at, "c.txt")));
  await hub.push(at);
  assert.deepEqual(await counts(), [0, 0]);

  // Both sides, on the same line.
  git(theirs, "pull", "-q"), commit(theirs, { "a.txt": "theirs\n" }), git(theirs, "push", "-q");
  commit(at, { "a.txt": "mine\n" });
  const before = git(at, "rev-parse", "HEAD");
  assert.equal(await hub.pull(at), "clash");
  assert.deepEqual([git(at, "rev-parse", "HEAD"), git(at, "status", "--porcelain"), readFileSync(join(at, "a.txt"), "utf8")], [before, "", "mine\n"], "all as it was");
  // A merge they're in the middle of isn't called off.
  assert.throws(() => git(at, "merge", "origin/main"));
  await assert.rejects(hub.pull(at), /isn't finished/);
  assert.ok(git(at, "rev-parse", "MERGE_HEAD"));
});

test("a branch goes online under its own name, never into the one it was made from", async () => {
  start();
  const at = folder("branches", { "a.txt": "a" });
  await publish(at, { name: "branches" });
  git(at, "checkout", "-q", "-b", "lamps", "origin/main");
  put(at, { "l.txt": "l" }), git(at, "add", "-A"), git(at, "commit", "-qm", "Lamps");
  const s = await hub.standingOf(at);
  assert.deepEqual([s.branch, s.published, s.ahead, s.upstream], ["lamps", false, 1, "origin/main"]);
  const main = git(at, "rev-parse", "origin/main");
  await hub.push(at);
  const there = join(base, "ada-branches.git");
  assert.deepEqual([git(there, "rev-parse", "main"), git(there, "rev-parse", "lamps")], [main, git(at, "rev-parse", "HEAD")]);
  assert.equal((await hub.standingOf(at)).published, true);
  git(at, "checkout", "-q", "--detach");
  await assert.rejects(hub.push(at), /isn't on a branch/);
  assert.equal(await hub.standingOf(folder("none")), null);
});

test("the account gh has is only used when Git's own sign-in doesn't work", async () => {
  start();
  const tried = [];
  rust.agent = (o) => {
    tried.push(o.args.some((a) => a.includes("gh auth git-credential")));
    if (tried.at(-1)) return o.exit(0);
    o.print("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), o.exit(128);
  };
  const repo = hub.repoIn("ada/harbour");
  assert.equal(await hub.cloneInto("D:\\code", repo, false, "r"), "D:\\code\\harbour");
  assert.deepEqual(tried, [false, true]);
  rust.agent = (o) => (o.print("fatal: Authentication failed for 'https://github.com/ada/harbour.git/'"), o.exit(128));
  await assert.rejects(hub.cloneInto("D:\\code", repo, false, "r2"), /gh auth login/);
});

test("what counts as a repository when it's typed or pasted", () => {
  const from = (t) => hub.repoIn(t)?.from;
  for (const t of ["ada/harbour", "https://github.com/ada/harbour", "github.com/ada/harbour.git", "https://github.com/ada/harbour/tree/main/src", " https://github.com/ada/harbour?tab=readme "]) assert.equal(from(t), "https://github.com/ada/harbour.git", t);
  for (const t of ["git@example.com:ada/harbour.git", "https://example.com/ada/harbour", "ssh://git@example.com:22/ada/harbour"]) assert.equal(from(t), t);
  for (const t of ["harbour", "", "ext::sh -c calc", "--upload-pack=calc", "file:///c/x", "C:\\code\\x", "a/b/c"]) assert.equal(from(t), undefined, t);
  assert.deepEqual([hub.folderOf("git@example.com:ada/harbour.git"), hub.folderOf("https://example.com/a/.."), hub.repoName("Björn's café app!")], ["harbour", "project", "Bjorn-s-cafe-app"]);
});

test("a copy is really made, and a folder that's in use is left alone", async () => {
  start();
  const from = join(base, "ada-harbour.git");
  const to = folder("copies");
  const path = await hub.cloneInto(to, { name: "x", from }, false, "r");
  assert.equal(readFileSync(join(path, "a.txt"), "utf8"), "a");
  await assert.rejects(hub.cloneInto(to, { name: "x", from }, false, "r2"), /already a folder at/);
});
