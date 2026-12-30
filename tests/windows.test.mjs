import assert from "node:assert/strict";
import { test } from "node:test";
import { answers, chat, fresh, rust, server, store } from "./app.mjs";

const windows = await server.ssrLoadModule("/src/lib/windows.ts");
const { own } = await server.ssrLoadModule("/src/lib/frames.ts");
const { useStore, go } = store;

/** Only as much of a page as opening one needs. */
const page = (focused = false) => {
  const attributes = {};
  const el = () => ({ append() {}, addEventListener() {}, setAttribute: (k, v) => (attributes[k] = v), toggleAttribute() {} });
  return { closed: false, addEventListener() {}, document: { hasFocus: () => focused, hidden: false, createElement: el, importNode: el, head: el(), body: el(), documentElement: el() }, attributes };
};

test("a chat moves to its own window and back", async () => {
  fresh({ group: "g" });
  useStore.setState((s) => ({ threads: [...s.threads, { ...chat("c"), id: "d" }], view: { page: "thread", id: "c" } }));
  Object.assign(document, { querySelectorAll: () => [] });
  document.documentElement.getAttribute = (name) => (name === "data-theme" ? "dark" : null);
  globalThis.MutationObserver = class { observe() {} };
  await windows.connectWindows();
  const w = page(true);
  globalThis.open = (address) => (address === expected && address.length > 40 ? w : null);
  const asked = [];
  let expected;
  answers.chat_window = ({ id, what, address }) => (asked.push(`${id || "main"} ${what}`), what === "expect" && (expected = address));
  await windows.openWindow("c");
  assert.deepEqual(asked, ["c expect", "c show"]);
  assert.equal(w.attributes["data-theme"], "dark");
  // The one it was next to stays.
  assert.deepEqual(useStore.getState().view, { page: "thread", id: "d" });
  assert.deepEqual(useStore.getState().windows, ["c"]);
  assert.ok(windows.inApp());

  // Going to it brings its window up and leaves the main one as it was.
  go({ page: "thread", id: "c" });
  assert.equal(asked.at(-1), "c focus");
  assert.equal(useStore.getState().view.id, "d");
  assert.ok(!rust.saved);

  await windows.keepOnTop("c", true);
  assert.equal(asked.at(-1), "c above");
  await windows.putBack("c");
  assert.deepEqual(useStore.getState().windows, []);
  assert.equal(useStore.getState().view.id, "c");
  assert.equal(own.size, 0);

  // It's still on top the next time, until that's switched off.
  await windows.openWindow("c");
  assert.deepEqual(asked.slice(-2), ["c show", "c above"]);
  await windows.keepOnTop("c", false);
  assert.equal(asked.at(-1), "c level");
  assert.equal(chat("c").onTop, undefined);
  await windows.putBack("c");
});
