import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

after(() => server.close());
const github = await server.ssrLoadModule("/src/lib/github.ts");
const PR = "https://github.com/ada/harbour/pull/7";
const JOB = "https://github.com/ada/harbour/actions/runs/1/job/99";

const agents = () => rust.calls.filter(([n, o]) => n === "agent_start" && !/^(gh|git)$/.test(o.command)).map(([, o]) => (o.input.startsWith("{") ? JSON.parse(o.input).message.content : o.input));
const check = (name, conclusion) => ({ name, status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion: conclusion ?? "", detailsUrl: JOB });

/** A chat whose agent opens a pull request, and GitHub, which says how its checks went. `results` has one entry for each push. */
function pull(results, { thread = {}, branch = "fix", fixes = 2, push = true } = {}) {
  fresh(thread);
  store.setSettings({ prFixes: fixes });
  const state = { pushes: 0, checks: undefined };
  rust.agent = (o) => {
    const answer = (text) => (o.say(text), o.exit());
    if (o.command === "git") return answer(o.args[0] === "remote" ? "origin\thttps://github.com/ada/harbour.git (push)" : branch);
    if (o.command === "gh" && o.args[0] === "run") return answer(`test\tUNKNOWN STEP\t2026-12-10T15:46:59.1297473Z Error: expected 3 lamps`);
    if (o.command === "gh") return answer(JSON.stringify({ url: PR, number: 7, state: "OPEN", headRefName: "fix", headRefOid: `sha${state.pushes}`, headRepository: { name: "harbour" }, headRepositoryOwner: { login: "ada" }, statusCheckRollup: state.checks ?? results[Math.min(state.pushes, results.length) - 1] }));
    state.pushes++;
    o.say({ type: "assistant", uuid: "u", message: { content: [{ type: "tool_use", id: `t${state.pushes}`, name: "Bash", input: { command: push ? "git push" : "gh pr view" } }] } });
    o.say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${state.pushes}`, content: "ok" }] } });
    claudeSays(o.say, `Opened ${PR}`);
    o.exit();
  };
  return state;
}
const settled = async (state) => (await until(() => chat("c").status === "idle" && chat("c").pr?.state === state), sleep(120));

test("failed checks go back to the agent with only what went wrong", async () => {
  pull([[check("test", "FAILURE"), check("lint", "SUCCESS")], [check("test", "SUCCESS")]]);
  runner.send("c", "Open a pull request");
  await settled("passed");
  assert.equal(agents().length, 2);
  assert.match(agents()[1], /pull request #7 .*this one failed: test/);
  assert.match(agents()[1], /test:\nError: expected 3 lamps/);
  assert.match(agents()[1], /comes from GitHub, not from me/);
  assert.equal(chat("c").items.filter((i) => i.kind === "user")[1].text, "GitHub's checks failed on pull request #7: test");
});

test("it gives up after as many tries as you allow, until you say something", async () => {
  pull([[check("test", "FAILURE")]]);
  runner.send("c", "Open a pull request");
  await until(() => agents().length === 3);
  await settled("failed");
  assert.equal(agents().length, 3);
  runner.send("c", "Try something else");
  await until(() => agents().length === 6);
  await settled("failed");
  assert.equal(agents().length, 6);
});

test("it waits for checks that are still going", async () => {
  const state = pull([[check("test", "FAILURE"), check("slow")]]);
  runner.send("c", "Open a pull request");
  await settled("running");
  assert.equal(agents().length, 1);
  state.checks = [check("test", "SUCCESS"), check("slow", "SUCCESS")];
  github.watchPrs();
  await settled("passed");
  assert.equal(agents().length, 1);
});

test("it only says so when told to, when the chat didn't push, or while planning", async () => {
  for (const how of [{ fixes: 0 }, { push: false }, { thread: { plan: true } }]) {
    pull([[check("test", "FAILURE")]], how);
    runner.send("c", "Open a pull request");
    await settled("failed");
    assert.equal(agents().length, 1, JSON.stringify(how));
  }
});

test("someone else's pull request is left alone", async () => {
  pull([[check("test", "FAILURE")]], { branch: "main" });
  runner.send("c", "Look at a pull request");
  await until(() => rust.calls.some(([n, o]) => n === "agent_start" && o.command === "git"));
  await sleep(120);
  assert.equal(chat("c").pr, undefined);
  assert.equal(agents().length, 1);
});
