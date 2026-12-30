import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { server } from "./app.mjs";

const { SETTINGS, findSettings } = await server.ssrLoadModule("/src/lib/findSettings.ts");
const source = (name) => readFileSync(new URL(`../src/components/${name}.tsx`, import.meta.url), "utf8");
const names = (query, more) => findSettings(query, more).map((s) => s.name);

test("every setting can be found, and is still there", () => {
  const main = source("Settings");
  const pages = [...main.match(/const PAGES = \[(.*?)\] as const/)[1].matchAll(/"(.*?)"/g)].map((m) => m[1]);
  const all = main + ["ThemesPage", "RemotePage", "ToolsPage"].map(source).join("");
  for (const [, name] of main.matchAll(/<Row name="(.*?)"/g)) assert.ok(SETTINGS.some((s) => s.name === name), `Settings' search can't find "${name}"`);
  for (const page of pages) assert.ok(SETTINGS.some((s) => s.page === page), page);
  for (const s of SETTINGS) {
    assert.ok(pages.includes(s.page), s.page);
    if (s.page !== s.name && s.page !== "Import") assert.ok(all.includes(s.at ?? s.name), `"${s.name}" is gone from the settings`);
  }
});

test("settings are found by their name, their page or other words", () => {
  assert.equal(names("token")[0], "Goal token limit");
  assert.deepEqual(names("tray"), ["Keep running when closed"]);
  assert.equal(names("GITHUB")[0], "If GitHub's checks fail");
  assert.ok(names("githubs").length);
  assert.ok(names("color").includes("Make a theme"));
  assert.ok(names("vs code").includes("From VS Code"));
  assert.equal(names("theme")[0], "Theme");
  // In the middle of a word doesn't count.
  assert.ok(!names("ode").length);
  assert.deepEqual([names(""), names("  "), names("zzz")], [[], [], []]);
  assert.deepEqual(names("tidy", [{ name: "tidy-up", page: "Skills" }]), ["tidy-up"]);
});
