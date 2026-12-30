import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { server } from "./app.mjs";

after(() => server.close());
const { LOOKS, PARTS, copyOf, lookOf, paint, readInstalled, readShared, shareText, varsOf, wear } = await server.ssrLoadModule("/src/lib/looks.ts");
const { contrast, mix } = await server.ssrLoadModule("/src/lib/colour.ts");
const { WIRE_COLORS } = await server.ssrLoadModule("/src/lib/types.ts");
const css = readFileSync("src/index.css", "utf8");

const BACKS = ["ground", "raised", "sunk"];
const faintest = (c) => Math.min(...WIRE_COLORS.map((w) => contrast(w, c.ground)));

test("every ready-made theme can be read, and keeps the wires as visible as the usual ones", () => {
  for (const look of LOOKS) {
    const { dark, colours: c } = paint(look);
    assert.equal(dark, look.side === "dark", look.name);
    const least = (what, value, most) => assert.ok(value >= most, `${look.name}: ${what} is ${value.toFixed(2)}, and should be ${most.toFixed(2)}`);
    for (const back of BACKS) {
      least(`text on ${back}`, contrast(c.ink, c[back]), 7);
      least(`quiet text on ${back}`, contrast(c.soft, c[back]), 4.5);
      least(`red on ${back}`, contrast(c.cut, c[back]), 4.5);
    }
    least("green", contrast(c.add, c.raised), 4.5);
    least("text on a button", contrast(c["on-accent"], c.accent), 4.5);
    for (const tone of ["add", "cut"]) least(`text on ${tone}`, contrast(c.ink, mix(c.raised, c[tone], 0.12)), 7);
    least("the faintest wire", faintest(c), faintest(paint(LOOKS.find((l) => l.side === look.side)).colours) * 0.93);
    // What it was given is what it shows.
    for (const p of PARTS) if (look[p]) assert.equal(c[p], look[p], `${look.name}: ${p}`);
  }
});

test("the page starts in the same colours as the usual themes", () => {
  for (const [selector, id] of [[':root, [data-theme="light"]', "mist"], ['[data-theme="dark"]', "slate"]]) {
    const at = css.indexOf(`\n${selector} {`);
    const block = Object.fromEntries([...css.slice(at, css.indexOf("}", at)).matchAll(/--([\w-]+): (#\w{6});/g)].map((m) => [m[1], m[2]]));
    const { colours } = paint(LOOKS.find((l) => l.id === id));
    for (const p of PARTS) if (p !== "accent") assert.equal(block[p], colours[p], `${id}: ${p}`);
  }
});

test("a theme that would be impossible to read is made readable", () => {
  const some = ["#000000", "#ffffff", "#777777", "#808080", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#8a4dff", "#123456"];
  for (const ground of some) for (const ink of some) for (const other of [undefined, ...some]) {
    const { colours: c } = paint({ id: "x", name: "x", side: "light", ground, ink, raised: other, sunk: other, soft: other, accent: other, add: other, cut: other });
    const about = `${ground} ${ink} ${other}`;
    assert.equal(c.ground, ground);
    for (const back of BACKS) for (const text of ["ink", "soft", "cut"]) assert.ok(contrast(c[text], c[back]) >= 4.5, `${about}: ${text} on ${back}`);
    assert.ok(contrast(c.add, c.raised) >= 4.5, `${about}: green`);
    assert.ok(contrast(c["on-accent"], c.accent) >= 4.5, `${about}: button`);
    assert.ok(contrast(c.accent, c.ground) >= 1.8 && contrast(c.accent, c.raised) >= 1.8, `${about}: accent`);
  }
});

test("a removed or unknown theme falls back to the usual one", () => {
  const mine = { id: "mine", name: "Mine", side: "dark", ground: "#101010", ink: "#ffffff" };
  assert.deepEqual([lookOf("dark", "black"), lookOf("dark", "mist"), lookOf("light", undefined), lookOf("dark", "mine", [mine]), lookOf("dark", "mine")].map((l) => l.id), ["black", "slate", "mist", "mine", "slate"]);
});

test("a copy starts out the same where it counts, and has a name of its own", () => {
  const kelp = LOOKS.find((l) => l.id === "kelp");
  const copy = copyOf(kelp, "a", ["my kelp"]);
  assert.deepEqual(copy, { id: "a", side: "dark", name: "My Kelp 2", ground: kelp.ground, ink: kelp.ink, accent: kelp.accent });
  // One of your own keeps everything.
  assert.deepEqual(copyOf({ ...copy, line: "#ff0000", font: "georgia" }, "b", []), { ...copy, id: "b", name: "My Kelp 2", line: "#ff0000", font: "georgia" });
});

test("a shared theme arrives as it was, even with a message around it", () => {
  const mine = { id: "a", side: "dark", name: "Mine", ground: "#101820", ink: "#f0f0f0", accent: "#ffcc00", line: "#334455", code: "consolas", corners: "round" };
  const text = shareText(mine);
  assert.doesNotMatch(text, /"id"/);
  const got = readShared(`try this one!\n\`\`\`json\n${text}\n\`\`\``, "b", ["Mine"]);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), { ...mine, id: "b", name: "Mine 2" });
});

test("only colours, a name and known choices are taken from a shared theme", () => {
  const got = readShared(JSON.stringify({ ground: "#fff", ink: "#000000", accent: "url(https://example.com)", line: "red;}", soft: 5, font: 'x"; evil', code: "x; evil", corners: ["round"], name: ` A\u202e\n${"b".repeat(90)}`, side: "dark", evil: 1 }), "b", []);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), { ground: "#ffffff", ink: "#000000", id: "b", side: "light", name: `A ${"b".repeat(38)}` });
  assert.doesNotMatch(JSON.stringify(varsOf(got)), /url|evil/);
  for (const bad of ["", "hello", "{", "[]", "{}", '{"ground":"#fff"}', '{"colors":{"editor.background":"nope"}}', "null"]) assert.throws(() => readShared(bad, "b", []), /theme/i, bad);
});

test("a VS Code theme works, comments and all", () => {
  const got = readShared(`{
    // "name": "not this",
    "name": "Night // Owl", /* a note */
    "type": "dark",
    "colors": { "editor.background": "#011627", "editor.foreground": "#d6deeb", "button.background": "#7e57c2cc", "sideBar.background": "#011627", },
    "tokenColors": [ { "scope": "comment", }, ],
  }`, "b", []);
  assert.deepEqual([got.name, got.side, got.ground, got.ink, got.accent], ["Night // Owl", "dark", "#011627", "#d6deeb", "#7e57c2"]);
});

test("changing back takes everything the last theme set with it", () => {
  const set = new Map();
  const root = { dataset: {}, style: { setProperty: (n, v) => set.set(n, v), removeProperty: (n) => set.delete(n) } };
  wear(LOOKS[0], root);
  const before = [...set];
  wear({ id: "x", name: "x", side: "dark", ground: "#000000", ink: "#ffffff", font: "georgia", code: "consolas", corners: "round" }, root);
  assert.deepEqual([root.dataset.theme, set.get("--sans"), set.get("--radius-lg")], ["dark", "Georgia, serif", "12.8px"]);
  wear(LOOKS[0], root);
  assert.deepEqual([...set], before);
});

test("a VS Code theme that leaves colours out gets the ones VS Code would use", () => {
  const got = (o) => (({ side, ground, ink }) => [side, ground, ink])(readShared(JSON.stringify(o), "b", []));
  assert.deepEqual(got({ name: "Dark+", include: "./dark_vs.json" }), ["dark", "#1e1e1e", "#d4d4d4"]);
  assert.deepEqual(got({ include: "./light_vs.json" }), ["light", "#ffffff", "#333333"]);
  assert.deepEqual(got({ colors: { "editor.background": "#f5f5f5" } }), ["light", "#f5f5f5", "#333333"]);
  assert.deepEqual(got({ tokenColors: [{ settings: { background: "#101010", foreground: "#eeeeee" } }] }), ["dark", "#101010", "#eeeeee"]);
});

test("an installed theme takes what it leaves out from the one it builds on", () => {
  const look = readInstalled(['{ "colors": { "button.background": "#ff0000", } }', '{ "colors": { "editor.background": "#202020", "button.background": "#00ff00" } }'], "Mine", true, "a");
  assert.deepEqual([look.name, look.side, look.ground, look.ink, look.accent], ["Mine", "dark", "#202020", "#d4d4d4", "#ff0000"]);
});

test("a theme can ask for any font by name, but only by name", () => {
  const code = (font) => varsOf({ ...LOOKS[0], code: font })["--code"];
  assert.equal(code("Fira Code"), '"Fira Code", "Commit Mono", ui-monospace, monospace');
  assert.match(code("jetbrains"), /JetBrains Mono Variable/);
  for (const bad of ['x"; color: red', "url(a)/", "a\\b", "", undefined, " "]) assert.equal(code(bad), "", bad);
  assert.equal(readShared(JSON.stringify({ ground: "#fff", ink: "#000", font: "Trebuchet MS", code: 'a", b' }), "b", []).font, "Trebuchet MS");
});

test("font files are sorted into families", async () => {
  const { faceOf, familiesOf } = await server.ssrLoadModule("/src/lib/fonts.ts");
  const face = (f) => Object.values(faceOf(f)).join(", ");
  assert.equal(face("FiraCode-BoldItalic.ttf"), "Fira Code, 700, italic");
   // What the file says about itself comes first.
  const inside = (file) => { const { name, weight, style } = faceOf(file, new Uint8Array(readFileSync(`C:/Windows/Fonts/${file}`)).buffer); return `${name}, ${weight}, ${style}`; };
  if (process.platform === "win32") assert.deepEqual(["arialbi.ttf", "consola.ttf", "courbd.ttf"].map(inside), ["Arial, 700, italic", "Consolas, 400, normal", "Courier New, 700, normal"]);
  // A file cut off halfway falls back to its name.
  assert.equal(faceOf("Iosevka-Bold.ttf", new Uint8Array([0, 1, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 1]).buffer).name, "Iosevka");
  assert.equal(face("Inter-VariableFont_opsz_wght.ttf"), "Inter, 400, normal");
  assert.equal(face("Source Sans SemiBold.otf"), "Source Sans, 600, normal");
  assert.equal(face("Black.woff2"), "Black, 400, normal");
  assert.deepEqual(familiesOf(["Iosevka-Bold.ttf", "Iosevka-Regular.ttf", "Other.otf"]), [{ name: "Iosevka", files: ["Iosevka-Bold.ttf", "Iosevka-Regular.ttf"] }, { name: "Other", files: ["Other.otf"] }]);
});
