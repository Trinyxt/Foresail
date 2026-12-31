// What agents remember, from their files to what's on the page.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { answers, server, store } from "./app.mjs";

after(() => server.close());
const memory = await server.ssrLoadModule("/src/lib/memory.ts");
const kept = (path, text, more = {}) => ({ kind: "claude", by: "Claude", everywhere: false, path, text, at: 1, ...more });

test("a memory shows its name and what it's about, without the part that's for finding it", () => {
  const read = (...a) => (({ title, about, body, always }) => [title, about, body, always])(memory.readMemory(kept(...a)));
  assert.deepEqual(read("C:\\m\\use-tabs.md", '---\r\nname: use-tabs\r\ndescription: "Tabs: always"\r\nmetadata:\r\n  type: feedback\r\n---\r\n\r\nNot spaces.'), ["Use tabs", "Tabs: always", "Not spaces.", false]);
  assert.deepEqual(read("/m/tide_times.md", "# Tides\n\nIn UTC."), ["Tide times", "Tides", "# Tides\n\nIn UTC.", false]);
  assert.deepEqual(read("/m/MEMORY.md", "- [A](a.md)"), ["List of memories", "", "- [A](a.md)", true]);
  // A line across the page isn't the end of something at the top.
  assert.deepEqual(read("/p/AGENTS.md", "Do this\n\n---\n\nname: x", { kind: "told" }), ["AGENTS.md", "Do this", "Do this\n\n---\n\nname: x", true]);
});

test("a workspace has what's known about each project in it once, and other computers aren't asked", async () => {
  const asked = [];
  const every = kept("C:/h/CLAUDE.md", "Be brief", { kind: "told", everywhere: true });
  answers.memory = ({ project }) => (asked.push(project), [...(project ? [kept(`${project}/a.md`, `About ${project}`)] : []), every]);
  const projects = [{ id: "a", name: "a", path: "C:/a" }, { id: "b", name: "b", path: "C:/b" }, { id: "s", name: "s", path: "C:/a", folders: ["a", "b"] }, { id: "r", name: "r", path: "ssh://box/app" }];
  store.useStore.setState({ projects });
  assert.deepEqual((await memory.memoryOf(projects[2])).map((m) => m.body), ["About C:/a", "Be brief", "About C:/b"]);
  assert.deepEqual((await memory.memoryOf(projects[3])).map((m) => m.body), ["Be brief"]);
  assert.deepEqual(asked, ["C:/a", "C:/b", null]);
  const all = await memory.memoryOf(projects[2]);
  assert.deepEqual([memory.findMemory(all, "BRIEF be").length, memory.findMemory(all, "about").length, memory.findMemory(all, "").length], [1, 2, 3]);
});

test("clearing notes takes them out of one project or all, and leaves other chats as they were", async () => {
  const { clearMemory } = await server.ssrLoadModule("/src/lib/notes.ts");
  const chat = (id, projectId, noted) => ({ id, projectId, items: [{ id: `${id}i`, kind: "text", text: "hi", ...(noted && { noted }) }] });
  store.useStore.setState({ projects: [{ id: "a", name: "a", path: "C:/a", notes: "x" }, { id: "b", name: "b", path: "C:/b", notes: "z" }], threads: [chat("1", "a", ["x"]), chat("2", "b", ["z"]), chat("3", "a")] });
  const before = store.useStore.getState().threads;
  const now = () => { const s = store.useStore.getState(); return [s.projects.map((p) => p.notes), s.threads.map((t) => t.items[0].noted), s.threads.map((t) => t.items[0].text)]; };
  clearMemory("a");
  assert.deepEqual(now(), [["", "z"], [undefined, ["z"], undefined], ["hi", "hi", "hi"]]);
  assert.equal(store.useStore.getState().threads[2], before[2]);
  clearMemory();
  assert.deepEqual(now().slice(0, 2), [["", ""], [undefined, undefined, undefined]]);
});
