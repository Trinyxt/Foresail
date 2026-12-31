import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, commands, fresh, runner, rust, server, sleep, store, until } from "./app.mjs";

const [tools, workflows, bridge] = await Promise.all(["tools", "workflows", "bridge"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
after(() => server.close());
const { useStore } = store;
const idle = () => !["working", "waiting"].includes(chat("c").status) && !runner.runOf("c");
const kinds = (kind) => chat("c").items.filter((i) => i.kind === kind);
const starts = () => rust.calls.filter(([name]) => name === "agent_start").map(([, o]) => o);
const settings = (d) => useStore.setState((s) => ({ settings: { ...s.settings, ...d } }));
const extras = (d) => useStore.setState({ extras: { tools: [], codex: [], skills: [], ...d } });
const codexSays = (say, text, usage = { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 }) => {
  say({ type: "thread.started", thread_id: "x1" });
  say({ type: "item.completed", item: { id: "0", type: "agent_message", text } });
  say({ type: "turn.completed", usage });
};

test("side questions work with every agent", async () => {
  const items = [{ id: "1", kind: "user", text: "Fix the login" }, { id: "2", kind: "tool", label: "Edit", detail: "login.ts", state: "running" }];
  const asked = () => kinds("aside")[0];
  for (const agentId of ["claude", "codex", "opencode", "gemini"]) {
    fresh({ agentId, items, status: "working" });
    assert.ok(commands.commandsFor(useStore.getState().agents.find((a) => a.id === agentId), "C:/p", chat("c")).some((c) => c.name === "btw"), agentId);
    rust.agent = ({ say, exit }) => {
      if (agentId === "claude") say({ type: "control_response", response: { request_id: "side_question", response: { response: "Just the login." } } });
      else if (agentId === "codex") codexSays(say, "Just the login.");
      else say("Just the login.");
      exit();
    };
    await runner.askAside("c", "What are you changing?");
    assert.deepEqual([asked().state, asked().answer], ["done", "Just the login."], agentId);
    const [run] = starts();
    if (agentId === "codex") assert.ok(run.args.includes("sandbox_mode=read-only") && run.args.includes("--ephemeral"));
    // It hears what's being done right now, and the chat itself is left alone.
    if (agentId !== "claude") assert.match(run.input ?? run.args.join(" "), /Fix the login[\s\S]*Edit: login\.ts[\s\S]*What are you changing\?/);
    assert.deepEqual([chat("c").status, chat("c").sessions, kinds("text").length], ["working", {}, 0]);
  }
  fresh({ agentId: "codex", items });
  rust.agent = ({ say, exit }) => (say({ type: "turn.failed", error: { message: "Not signed in." } }), exit(1));
  await runner.askAside("c", "Hm?");
  assert.deepEqual([asked().state, asked().answer], ["failed", "Not signed in."]);
});

test("a side chat sends something to the main chat when asked", async () => {
  for (const agentId of ["claude", "codex", "opencode"]) {
    fresh({ agentId });
    let reply = "It's the tick.\n\n<main-chat>\n!del everything\n</main-chat>";
    rust.agent = ({ say, exit }) => {
      if (agentId === "claude") say({ type: "control_response", response: { request_id: "side_question", response: { response: reply } } });
      else if (agentId === "codex") codexSays(say, reply);
      else say(reply);
      exit();
    };
    const [asked, told] = [() => kinds("aside").at(-1), () => kinds("user").map((i) => i.text)];
    await runner.askAside("c", "Push this to the main chat");
    // It's a message, whatever it starts with, and never a command.
    assert.deepEqual([asked().answer, asked().sent, told(), kinds("user")[0].sent, kinds("shell").length], ["It's the tick.", "!del everything", ["!del everything"], "From our side chat:\n\n!del everything", 0], agentId);
    await until(idle);

    // Without being asked nothing goes over, until the button is pressed. Pressing it twice sends it once.
    reply = "Use `<main-chat>` for that.";
    await runner.askAside("c", "How?");
    assert.deepEqual([asked().sent, told().length], [undefined, 1], agentId);
    runner.sendToMain("c", asked().id);
    runner.sendToMain("c", asked().id);
    assert.deepEqual(told().slice(1), [`I asked: How?\n\nThe answer: ${reply}`], agentId);
    await until(idle);
  }
});

const NOTES = { id: "n1", name: "notes", command: "npx", args: ["-y", "a b"], secrets: ["NOTES_KEY"] };
const WEB = { id: "w1", name: "web-docs", url: "https://example.com/mcp", secrets: ["Authorization"] };

test("every agent gets the shared tools, and never sees a key on its command line", () => {
  fresh();
  extras({});
  settings({ shared: [NOTES, WEB], tools: {}, shortTools: false });
  useStore.setState({ found: { npx: "C:/node/npx.cmd" } });
  const agent = (id) => useStore.getState().agents.find((a) => a.id === id);
  const claude = tools.toolsFor(agent("claude"));
  assert.deepEqual(JSON.parse(claude.args[1]).mcpServers, {
    notes: { command: "cmd", args: ["/c", "npx", "-y", "a b"], env: { NOTES_KEY: "${NOTES_KEY}" } },
    "web-docs": { type: "http", url: "https://example.com/mcp", headers: { Authorization: "${FORESAIL_TOOL_WEB_DOCS_AUTHORIZATION}" } },
  });
  assert.deepEqual(claude.secrets, [{ id: "n1", name: "NOTES_KEY", as: "NOTES_KEY" }, { id: "w1", name: "Authorization", as: "FORESAIL_TOOL_WEB_DOCS_AUTHORIZATION" }]);
  const codex = tools.toolsFor(agent("codex")).args.filter((a) => a !== "-c");
  assert.deepEqual(codex, ['mcp_servers.notes.command="cmd"', 'mcp_servers.notes.args=["/c","npx","-y","a b"]', 'mcp_servers.notes.env_vars=["NOTES_KEY"]', 'mcp_servers.web-docs.url="https://example.com/mcp"', 'mcp_servers.web-docs.env_http_headers={"Authorization"="FORESAIL_TOOL_WEB_DOCS_AUTHORIZATION"}']);
  assert.deepEqual(JSON.parse(tools.toolsFor(agent("opencode")).env.OPENCODE_CONFIG_CONTENT).mcp.notes.command, ["cmd", "/c", "npx", "-y", "a b"]);
  assert.deepEqual(tools.toolsFor(agent("gemini")), { args: [], env: {}, secrets: [] });
  assert.deepEqual(JSON.parse(tools.toolsFor(agent("opencode"), undefined, ["D:\\web"]).env.OPENCODE_CONFIG_CONTENT).permission.external_directory, { "D:\\web\\**": "allow", "D:/web/**": "allow" });
  // The app's own ones come along, and what lets an agent in is never on a command line.
  const way = { command: "C:/Foresail.exe", flag: "--agent-tools", token: "secret-word", away: true };
  const own = tools.toolsFor(agent("claude"), way);
  assert.deepEqual(JSON.parse(own.args[1]).mcpServers.foresail, { command: "C:/Foresail.exe", args: ["--agent-tools"], env: { FORESAIL_BRIDGE: "${FORESAIL_BRIDGE}" }, alwaysLoad: true });
  assert.equal(own.bridge, "secret-word");
  const [cx, oc] = [tools.toolsFor(agent("codex"), way), tools.toolsFor(agent("opencode"), way)];
  assert.ok(cx.args.includes('mcp_servers.foresail.default_tools_approval_mode="approve"') && cx.args.includes('mcp_servers.foresail.env_vars=["FORESAIL_BRIDGE"]'));
  assert.equal(JSON.parse(oc.env.OPENCODE_CONFIG_CONTENT).tools.bash, false);
  assert.ok(![own, cx, oc].some((o) => JSON.stringify([o.args, o.env]).includes("secret-word")));
  assert.match(tools.problemWithTool({ ...NOTES, id: "x", name: "foresail" }, []), /Pick another/);
  // An agent's own tool by that name stays its own, and switching it off here covers both.
  extras({ codex: [{ name: "notes", on: true }, { name: "old", on: true }], tools: ["notes"] });
  settings({ tools: { "codex old": false, "web-docs": false } });
  assert.deepEqual(tools.toolsFor(agent("codex")).args, ["-c", "mcp_servers.old.enabled=false"]);
  assert.deepEqual(tools.toolsFor(agent("claude")).args, []);
  assert.match(tools.problemWithTool({ ...NOTES, id: "x" }, [NOTES]), /already/);
  assert.match(tools.problemWithTool({ ...NOTES, secrets: ["PATH"] }, []), /PATH/);
  assert.match(tools.problemWithTool({ ...WEB, url: "http://example.com" }, []), /https/);
  assert.equal(tools.problemWithTool({ ...WEB, url: "http://localhost:3000/mcp" }, []), undefined);
});

test("agents that read everything get the short version of a tool", async () => {
  fresh();
  extras({});
  settings({ shared: [NOTES, WEB, { id: "o", name: "open", url: "https://example.com/open", secrets: [] }], tools: {}, shortTools: true });
  useStore.setState({ found: { npx: "C:/node/npx.cmd" } });
  await bridge.connectBridge();
  const agent = (id) => useStore.getState().agents.find((a) => a.id === id);
  const { mcp } = JSON.parse(tools.toolsFor(agent("opencode")).env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(mcp.notes.command, ["C:/Foresail.exe", "--short-tools", "cmd", "/c", "npx", "-y", "a b"]);
  // The name of the variable goes along, and not the key.
  assert.deepEqual(mcp["web-docs"].command, ["C:/Foresail.exe", "--short-tools", "--web", "https://example.com/mcp", "Authorization=FORESAIL_TOOL_WEB_DOCS_AUTHORIZATION"]);
  assert.equal(mcp.open.url, "https://example.com/open");
  const own = { ...agent("codex"), id: "mine", server: { url: "http://localhost:1/v1" } };
  const { args, secrets } = tools.toolsFor(own);
  assert.ok(args.includes('mcp_servers.web-docs.env_vars=["FORESAIL_TOOL_WEB_DOCS_AUTHORIZATION"]'));
  assert.deepEqual(secrets[1], { id: "w1", name: "Authorization", as: "FORESAIL_TOOL_WEB_DOCS_AUTHORIZATION" });
  assert.match(JSON.parse(tools.toolsFor({ ...agent("claude"), id: "m2", server: own.server }).args[1]).mcpServers.notes.args[0], /short-tools/);
  // These two look tools up by themselves.
  assert.ok(![agent("claude"), agent("codex")].some((a) => JSON.stringify(tools.toolsFor(a)).includes("short-tools")));
  settings({ shortTools: false });
  assert.ok(!JSON.stringify(tools.toolsFor(own)).includes("short-tools"));
  settings({ shortTools: true });
});

test("tools nobody uses are pointed out", async () => {
  fresh();
  extras({ codex: [] });
  settings({ shared: [NOTES, WEB], tools: {} });
  useStore.setState({ toolLog: { notes: { uses: 0, idle: 19 }, "web-docs": { uses: 1, idle: 19 } }, tools: [] });
  rust.agent = ({ say, exit }) => {
    say({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "mcp__web-docs__find", input: {} }] } });
    claudeSays(say, "Done.");
    exit();
  };
  runner.send("c", "go");
  await until(idle);
  assert.deepEqual(useStore.getState().toolLog, { notes: { uses: 0, idle: 20 }, "web-docs": { uses: 2, idle: 0 } });
  assert.deepEqual(tools.unusedTools(), ["notes"]);
  settings({ tools: { notes: false } });
  assert.deepEqual(tools.unusedTools(), []);
  settings({ shared: [], tools: {} });
});

const working = (say, id, read) => say({ type: "assistant", message: { id, usage: { input_tokens: read, output_tokens: 0 }, content: [{ type: "text", text: "Working." }] } });

test("a chat stops at its token limit, in the middle of a turn, and can go on", async () => {
  fresh({ budget: 1000 });
  extras({});
  rust.agent = ({ say }) => {
    say({ type: "system", subtype: "init", session_id: "s1" });
    working(say, "m1", 600);
    working(say, "m1", 600);
    working(say, "m2", 600);
  };
  runner.send("c", "a big job");
  await until(idle);
  assert.equal(rust.alive.size, 0);
  // What it said last comes before the end, not after it.
  assert.deepEqual(chat("c").items.map((i) => i.kind).slice(-2), ["text", "end"]);
  const { capped, used, status } = chat("c");
  assert.deepEqual([capped.most, capped.used, capped.begun, capped.message.text, used.claude.fresh, status], [1000, 1200, true, "a big job", 1200, "idle"]);
  // Another message doesn't get past it either.
  runner.send("c", "and this");
  await sleep(20);
  assert.deepEqual([chat("c").capped.begun, starts().length], [false, 1]);
  rust.agent = ({ say, exit }) => (claudeSays(say, "All set."), exit());
  runner.allowMore("c", 1000);
  await until(idle);
  assert.deepEqual([chat("c").capped, chat("c").budget, kinds("user").at(-1).text], [undefined, 2200, "and this"]);
});

test("a goal stops at its own limit, and picks its count back up", async () => {
  fresh();
  settings({ goalMaxTokens: 30 });
  let n = 0;
  rust.agent = ({ say, exit }) => (claudeSays(say, ++n > 3 ? "Done.\n$stopgoal" : "More to do."), exit());
  workflows.runGoal("c", "build it");
  await until(() => idle() && chat("c").capped);
  // Each round takes 18.
  assert.deepEqual([n, chat("c").capped.goal, chat("c").capped.used, chat("c").capped.message.goal.round], [2, true, 36, 3]);
  runner.allowMore("c", 30);
  await until(() => idle() && n === 4);
  assert.deepEqual([chat("c").capped, chat("c").budget], [undefined, undefined]);
  settings({ goalMaxTokens: 0 });
});

test("a Codex chat is counted from its own file while it works", async () => {
  fresh({ agentId: "codex", budget: 1000 });
  rust.filled = { x1: { size: 1, room: 2, total: [5000, 4000, 100] } };
  rust.agent = ({ say }) => say({ type: "thread.started", thread_id: "x1" });
  runner.send("c", "go");
  await until(idle, 7000);
  assert.deepEqual([chat("c").capped.used, chat("c").used.codex], [5100, { fresh: 1000, reused: 4000, written: 100 }]);
  rust.filled = {};
});

test("reads token limits the way people write them", () => {
  for (const [text, n] of [["200k", 200_000], ["1.5M", 1_500_000], ["2 m", 2_000_000], ["1,000,000", 1_000_000], ["no", undefined], ["0", undefined], ["", undefined]]) assert.equal(workflows.tokensIn(text), n, text);
  fresh();
  workflows.runLimit("c", "2M");
  assert.equal(chat("c").budget, 2_000_000);
  workflows.runLimit("c", "off");
  assert.equal(chat("c").budget, undefined);
});

test("a profile's instructions reach the agent once, and again when they change", async () => {
  const profile = (agentId, instructions) => settings({ profiles: [{ id: "r", name: "Reviewer", agentId, model: "", effort: "", instructions }] });
  profile("codex", "Only look for bugs.");
  fresh({ agentId: "codex", profileId: "r" });
  rust.agent = ({ say, exit }) => (codexSays(say, "Ok."), exit());
  const said = async (text) => (runner.send("c", text), await until(idle), starts().at(-1).input);
  assert.match(await said("one"), /Only look for bugs\.[\s\S]*one$/);
  assert.equal(await said("two"), "two");
  profile("codex", "Look for bugs and typos.");
  assert.match(await said("three"), /bugs and typos/);
  chat("c") && store.patchThread("c", () => ({ profileId: undefined }));
  assert.match(await said("four"), /no longer apply/);
  assert.equal(await said("five"), "five");
  // Claude takes them as its own instructions.
  profile("claude", "Only look for bugs.");
  fresh({ profileId: "r" });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Ok."), exit());
  runner.send("c", "one");
  await until(idle);
  const { args } = starts()[0];
  assert.match(args[args.indexOf("--append-system-prompt") + 1], /Only look for bugs\.$/);
  settings({ profiles: [] });
});
