import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, claudeSays, fresh, given, runner, rust, server, store, until, use } from "./app.mjs";

after(() => server.close());
const { localPage } = await server.ssrLoadModule("/src/lib/preview.ts");
const scripts = await server.ssrLoadModule("/src/lib/pageScripts.ts");

const done = () => until(() => chat("c").status === "idle");
const asked = () => rust.calls.filter(([n]) => n === "page_ask").map(([, a]) => a.method);
/** Lets an agent do something with its tools, and gives back what they said. */
async function turn(thread, job, agent) {
  fresh(thread);
  let said;
  rust.agent = async (o) => {
    said = await job(o.run, o);
    claudeSays(o.say, "Done");
    o.exit();
  };
  runner.send("c", "Go");
  await done();
  return said;
}

test("the scripts that run in a page are valid", () => {
  for (const s of Object.values(scripts)) assert.doesNotThrow(() => new Function(`return ${s}`));
});

test("agents get to see pages, except while planning or when it's switched off", async () => {
  const page = (all) => all.filter((n) => n.endsWith("_page"));
  assert.deepEqual(page(await turn({}, given)), ["see_page", "use_page"]);
  assert.deepEqual(page(await turn({ plan: true }, given)), ["see_page"]);
  assert.deepEqual(page(await turn({ projectId: null }, given)), []);
  store.setSettings({ pageTools: false });
  assert.deepEqual(page(await turn({}, given)), []);
  store.setSettings({ pageTools: true });
});

test("only pages on this computer are opened", async () => {
  const said = await turn({}, async (run) => [await use(run, "see_page", { url: "https://example.com" }), await use(run, "see_page", { url: "file:///C:/secret.txt" }), await use(run, "see_page"), await use(run, "use_page", { steps: [{ do: "click", target: "1" }] })]);
  assert.match(said[0], /^ERROR Only pages on this computer/);
  assert.match(said[1], /^ERROR Only pages on this computer/);
  assert.match(said[2], /^ERROR No page is running yet/);
  assert.match(said[3], /^ERROR Open the page with see_page first/);
  assert.ok(!asked().includes("Page.navigate"));
  assert.ok(!localPage("http://evil.localhost.example.com"));
});

test("an agent's browser is gone once the agent is", async () => {
  await turn({}, (run) => use(run, "see_page", { url: "https://example.com" }));
  const [, opened] = rust.calls.find(([n]) => n === "page_open");
  assert.deepEqual(rust.calls.filter(([n]) => n === "page_close").map(([, a]) => a.id), [opened.id]);
});
