import assert from "node:assert/strict";
import { after, test } from "node:test";
import { server } from "./app.mjs";

after(() => server.close());
const [paths, pictures, native, prose, react, dom] = await Promise.all([
  ...["paths", "pictures", "native"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)),
  server.ssrLoadModule("/src/components/Prose.tsx"),
  import("react"),
  import("react-dom/server"),
]);
const draw = (what, text) => dom.renderToStaticMarkup(react.createElement(prose[what], { text }));

test("finds paths in ordinary words, however they end", () => {
  assert.deepEqual(paths.cutPaths("It's in E:\\my game\\out, and C:/b."), [{ text: "It's in ", path: false }, { text: "E:\\my game\\out, and ", path: true }, { text: "C:/b.", path: true }]);
  assert.deepEqual(paths.cutPaths("See https://x.com/a and/or ratio 3:/4"), [{ text: "See https://x.com/a and/or ratio 3:/4", path: false }]);
  assert.ok(paths.cutPaths("%APPDATA%\\Foresail")[0].path && paths.cutPaths("~/.config")[0].path);
  const ends = paths.endings("E:\\my game\\out, and more");
  assert.ok(ends.includes("E:\\my game\\out") && ends[0] === "E:\\my game\\out, and more");
  assert.ok(paths.endings("E:\\a.ts:12:3.").includes("E:\\a.ts") && paths.endings("C:\\a (x86)\\b").includes("C:\\a (x86)\\b"));
});

test("knows where a path on its own leads", () => {
  const at = (p, cwd = "C:\\p") => paths.whereTo(p, cwd);
  assert.deepEqual(["src/lib", "a.ts:12", "src\\a.ts#L4-L9", "E:\\my game", "file:///E:/a%20b", "/E:/x/y.ts:3"].map((p) => at(p)), ["C:\\p/src/lib", "C:\\p/a.ts", "C:\\p/src\\a.ts", "E:\\my game", "E:/a b", "E:/x/y.ts"]);
  assert.deepEqual(["npm run dev", "useState", "/api/users", "\\\\server\\x", "//server/x", "@scope/name", "--flag/x", "https://x.com/a", "src/*.ts"].map((p) => at(p)), Array(9).fill(null));
  assert.equal(at("src/lib", "ssh://me@box/home/me"), null);
});

test("looks paths up together, and once", async () => {
  const asked = [];
  native.native.pathsHere = async (p) => (asked.push(p), p.map((x) => (x.endsWith("here") ? "folder" : null)));
  assert.deepEqual(await Promise.all(["C:/here", "C:/gone", "C:/here"].map(paths.lookUp)), ["folder", null, "folder"]);
  assert.equal(await paths.lookUp("C:/here"), "folder");
  assert.deepEqual(asked, [["C:/here", "C:/gone"]]);
  assert.match(draw("Prose", "Look in C:/here, please"), /C:\/here<\/a>, please/);
});

test("Windows paths keep their backslashes", () => {
  assert.equal(pictures.readablePaths("In E:\\a\\.out\\_b_ and `E:\\a\\.b`"), "In E:\\a\\\\.out\\\\\\_b\\_ and `E:\\a\\.b`");
  assert.equal(pictures.readablePaths("```\nE:\\a\\.b\n```"), "```\nE:\\a\\.b\n```");
  assert.match(draw("Prose", "**E:\\a\\.out\\_b_\\**"), /<strong>E:\\a\\\.out\\_b_\\<\/strong>/);
});

test("what you type is formatted, and keeps its lines and tags", () => {
  assert.equal(draw("Typed", "one\ntwo **three**"), "<p>one<br/>\ntwo <strong>three</strong></p>");
  assert.match(draw("Typed", "<div>\nhi\n</div>"), /<p>&lt;div&gt;<br\/>\nhi<br\/>\n&lt;\/div&gt;<\/p>/);
  assert.match(draw("Typed", "- a\n- b"), /<ul>[^]*<li>a<\/li>/);
  assert.match(draw("Prose", "`http://localhost:3000` or `localhost:5173`, https://x.com/a."), /href="http:\/\/localhost:3000"[^]*href="http:\/\/localhost:5173"[^]*href="https:\/\/x.com\/a"[^>]*>https:\/\/x.com\/a<\/a>\./);
  assert.doesNotMatch(draw("Prose", "[x](javascript:alert(1))"), /<a/);
});
