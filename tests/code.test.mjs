import assert from "node:assert/strict";
import { after, test } from "node:test";
import { server } from "./app.mjs";

const { languageOf, pieces } = await server.ssrLoadModule("/src/lib/code.ts");
after(() => server.close());
/** The parts with a colour. */
const coloured = (code, language) => pieces(code, language).filter((p) => p.kind).map((p) => `${p.kind}:${p.text}`);

test("knows what code is in", () => {
  assert.deepEqual(["ts", "C++", "ps1", "src/app/main.rs", "Dockerfile", "brainfuck", ""].map((l) => languageOf(l)), ["TypeScript", "C++", "PowerShell", "Rust", "Dockerfile", "Brainfuck", ""]);
  assert.equal(languageOf("", "mov rax, rbx\npush rax\nmovups xmm0, [r11]\njmp qword ptr [rsp-8]"), "Assembly");
  assert.equal(languageOf("", "Add the file\nand then\ngo to the page\nand press it"), "", "words aren't code");
  assert.equal(languageOf("", "@@ -1,2 +1,2 @@\n-a\n+b"), "Diff");
});

test("colours words, strings, numbers and comments", () => {
  assert.deepEqual(coloured('const a = run("// no", 0x1F); // yes', "TypeScript"), ["word:const", "name:run", 'text:"// no"', "number:0x1F", "note:// yes"]);
  assert.deepEqual(coloured("mov rax, [r10+32] ; it's here\nnext:", "Assembly"), ["word:mov", "number:32", "note:; it's here", "name:next"]);
  assert.deepEqual(coloured('{ "a": "b", "c": true }', "JSON"), ['name:"a"', 'text:"b"', 'name:"c"', "word:true"]);
  assert.deepEqual(coloured("fn f<'a>(x: &'a str) { 'b' }", "Rust"), ["word:fn", "text:'b'"]);
  assert.deepEqual(coloured("select * from t -- all", "SQL"), ["word:select", "word:from", "note:-- all"]);
  assert.deepEqual(coloured("echo ${#a} # say", "Shell"), ["note:# say"]);
  assert.deepEqual(coloured('<a href="x">for</a>', "HTML"), ["word:a", "name:href", 'text:"x"', "word:a"]);
  assert.deepEqual(coloured("-old\n+new\n same", "Diff"), ["cut:-old\n", "add:+new\n"]);
});

test("never loses a letter, and is quick with a lot of code", () => {
  const odd = "`open ${a\n'''\n/* never closed \"\\\n\t#!/é→😀 <!-- '";
  const long = "a.b('x\", \\\n".repeat(5_000);
  for (const l of ["TypeScript", "Python", "Rust", "HTML", "YAML", "Assembly", "Diff", "Shell", "INI", "Lua", "Text", "Nonsense"]) {
    for (const code of [odd, long, ""]) assert.equal(pieces(code, l).map((p) => p.text).join(""), code, l);
  }
  const began = performance.now();
  pieces(long, "TypeScript");
  assert.ok(performance.now() - began < 500);
});
