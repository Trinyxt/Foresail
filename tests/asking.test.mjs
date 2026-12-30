import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, given, runner, rust, server, sleep, until, use } from "./app.mjs";

const adapters = await server.ssrLoadModule("/src/lib/adapters.ts");
after(() => server.close());
const asked = () => chat("c").items.findLast((i) => i.kind === "question");
const idle = () => !runner.runOf("c");
const answer = (answers) => adapters.answerQuestion(runner.runOf("c"), "c", asked(), answers);
const TWO = { questions: [{ question: "Which colour?", options: [{ label: "Teal", description: "Calm" }, "Rose"] }, { question: "Which sizes?", several: true, options: ["S", "M", "L"] }] };

test("an agent without a way of its own asks with a menu, and waits", async () => {
  fresh({ agentId: "codex" });
  let said, words, tools;
  rust.agent = async ({ run, input, say, exit }) => {
    words = input;
    tools = await given(run);
    say({ type: "item.started", item: { id: "0", type: "mcp_tool_call", server: "foresail", tool: "ask_user", arguments: TWO, status: "in_progress" } });
    said = await use(run, "ask_user", TWO);
    say({ type: "item.completed", item: { id: "1", type: "agent_message", text: "Fine." } });
    say({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
    exit();
  };
  runner.send("c", "Make a shirt");
  await until(asked);
  assert.ok(tools.includes("ask_user"));
  assert.match(words, /ask with the ask_user tool/);
  assert.deepEqual([chat("c").status, asked().state, asked().input.questions[0].options, asked().input.questions[1].multiSelect], ["waiting", "open", [{ label: "Teal", description: "Calm" }, { label: "Rose" }], true]);
  // Asked once, not also listed as a tool.
  assert.equal(chat("c").items.filter((i) => i.kind === "tool").length, 0);
  await sleep(30);
  assert.equal(said, undefined);
  await answer({ "Which sizes?": "S, M" });
  await until(idle);
  assert.match(said, /^Which colour\?\n\(Skipped\. .*\)\n\nWhich sizes\?\nS, M$/);
  assert.deepEqual([asked().state, asked().answers, chat("c").status], ["answered", { "Which sizes?": "S, M" }, "idle"]);
});

test("Claude asks in its own way, and hears what was skipped", async () => {
  fresh();
  const questions = TWO.questions.map((q) => ({ ...q, options: [{ label: "A" }, { label: "B" }] }));
  let tools;
  rust.agent = async ({ run, say }) => {
    tools = await given(run);
    say({ type: "control_request", request_id: "q1", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } } });
  };
  runner.send("c", "Make a shirt");
  await until(asked);
  assert.ok(!tools.includes("ask_user"));
  await answer({ "Which colour?": "Something of mine" });
  const { response } = JSON.parse(rust.calls.findLast(([name, o]) => name === "agent_write" && o.line.includes("control_response"))[1].line).response;
  assert.equal(response.behavior, "allow");
  assert.equal(response.updatedInput.answers["Which colour?"], "Something of mine");
  assert.match(response.updatedInput.answers["Which sizes?"], /^\(Skipped/);
  assert.deepEqual([asked().answers, chat("c").status], [{ "Which colour?": "Something of mine" }, "working"]);
  runner.stop("c");
});

test("a question that can't be shown is turned down, and one nobody waits for is closed", async () => {
  fresh({ agentId: "codex" });
  const wrong = [];
  rust.agent = async ({ run }) => {
    for (const questions of [[], "x", [{ question: "", options: ["a", "b"] }], [{ question: "Q", options: ["a"] }], [{ question: "Q", options: ["a", "a"] }], [TWO.questions[0], TWO.questions[0]]]) wrong.push(await use(run, "ask_user", { questions }));
    use(run, "ask_user", TWO);
  };
  runner.send("c", "Go");
  await until(asked);
  assert.equal(wrong.length, 6);
  assert.ok(wrong.every((w) => w.startsWith("ERROR ")), wrong.join("\n"));
  const item = asked();
  runner.stop("c");
  assert.equal(asked().state, "expired");
  await assert.rejects(adapters.answerQuestion(undefined, "c", item, {}), /already finished/);
});
