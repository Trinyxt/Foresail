/** What language code is in, and which parts of it get a colour. It only knows words, strings, numbers and comments, which is enough to read by. */

export type Kind = "note" | "text" | "number" | "word" | "name" | "add" | "cut";
export type Piece = { text: string; kind?: Kind };

/** The name of each language, and everything agents call it. */
const NAMES: Record<string, string> = {
  TypeScript: "ts typescript mts cts tsx", JavaScript: "js javascript mjs cjs jsx node", Python: "py python python3", Rust: "rs rust", Go: "go golang", C: "c h", "C++": "cpp c++ cc cxx hpp", "C#": "cs csharp c#",
  Java: "java", Kotlin: "kt kotlin kts", Swift: "swift", Dart: "dart", PHP: "php", Ruby: "rb ruby", Lua: "lua luau", Zig: "zig", Scala: "scala", GLSL: "glsl hlsl wgsl", Elixir: "ex exs elixir", R: "r",
  Shell: "sh bash zsh shell console fish", PowerShell: "ps1 powershell pwsh ps", "Batch file": "bat cmd batch", SQL: "sql postgres postgresql mysql sqlite", Haskell: "hs haskell",
  Assembly: "asm assembly nasm masm x86asm x86 armasm arm s", HTML: "html htm", XML: "xml svg xaml", Vue: "vue", Svelte: "svelte", CSS: "css", SCSS: "scss sass less",
  JSON: "json jsonc json5", YAML: "yaml yml", TOML: "toml", INI: "ini env dotenv conf properties cfg", Dockerfile: "dockerfile docker", Makefile: "make makefile mk cmake", Nginx: "nginx", GraphQL: "graphql gql",
  Diff: "diff patch", Markdown: "md markdown mdx", Text: "text txt plaintext plain log output",
};
const KNOWN = new Map(Object.entries(NAMES).flatMap(([name, all]) => all.split(" ").map((a) => [a, name] as const)));

const set = (words: string) => new Set(words.split(" "));
const COMMON = set("abstract as async await bool break case catch char class const continue constexpr crate def default defer delete do double dyn else enum export extends extern false final finally float fn for foreach from func function go if impl implements import in include inline instanceof int interface is let long loop match mod module move mut namespace new nil null nullptr of operator override package private protected pub public readonly ref return self short signed sizeof static string struct super switch template this throw throws trait true try type typedef typename typeof undefined union unsafe unsigned use using val var virtual void volatile when where while with yield");
const WORDS: Record<string, Set<string>> = {
  Python: set("and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield"),
  Ruby: set("alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue return self super then true unless until when while yield require"),
  Lua: set("and break continue do else elseif end export false for function if in local nil not or repeat return then true type until while"),
  Elixir: set("alias and case cond def defmodule defp do else end false fn for if import in nil not or quote receive require rescue true try unless use when with"),
  Haskell: set("case class data deriving do else if import in instance let module newtype of then type where"),
  Shell: set("case do done elif else esac exit export fi for function if in local return set source sudo then until while"),
  PowerShell: set("begin break catch continue do else elseif end exit filter finally for foreach function if in param process return switch throw try until while"),
  "Batch file": set("call cd do echo else exit for goto if in not pause set setlocal shift start"),
  SQL: set("add all alter and as asc begin between by case cascade check column commit constraint create cross database default delete desc distinct drop else end exists false foreign from full function grant group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right rollback select set table then transaction trigger true union unique update values view when where with"),
  Dockerfile: set("add arg as cmd copy entrypoint env expose from healthcheck label run shell user volume workdir"),
  HTML: new Set(),
  XML: new Set(),
  Data: set("true false null yes no on off"),
};
/** In these, big and small letters are the same. */
const ANY_CASE = set("SQL PowerShell Dockerfile Assembly");
ANY_CASE.add("Batch file");
const MARKUP = set("HTML XML Vue Svelte");
const DATA = set("JSON YAML TOML INI");
const PLAIN = set("Text Markdown");

const SLASHES = "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)";
const HASH = "(?<![^\\s;(])#[^\\n]*";
const NOTES: Record<string, string> = {
  Python: HASH, Ruby: HASH, Elixir: HASH, R: HASH, Shell: HASH, YAML: HASH, TOML: HASH, Dockerfile: HASH, Makefile: HASH, Nginx: HASH, GraphQL: HASH,
  PowerShell: `<#[\\s\\S]*?(?:#>|$)|${HASH}`, INI: "(?<=^|\\n)[ \\t]*[#;][^\\n]*", PHP: `${SLASHES}|${HASH}`, "Batch file": "(?<=^|\\n)[ \\t]*(?:::|[rR][eE][mM]\\b)[^\\n]*",
  SQL: "--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)", Lua: "--\\[\\[[\\s\\S]*?(?:\\]\\]|$)|--[^\\n]*", Haskell: "--[^\\n]*|\\{-[\\s\\S]*?(?:-\\}|$)", Assembly: `;[^\\n]*|${SLASHES}`, CSS: "\\/\\*[\\s\\S]*?(?:\\*\\/|$)",
  HTML: "<!--[\\s\\S]*?(?:-->|$)", XML: "<!--[\\s\\S]*?(?:-->|$)", Vue: "<!--[\\s\\S]*?(?:-->|$)", Svelte: "<!--[\\s\\S]*?(?:-->|$)",
};
const DOUBLE = '"(?:\\\\.|[^"\\\\\\n])*"';
const SINGLE = "'(?:\\\\.|[^'\\\\\\n])*'";
const TEXTS: Record<string, string> = {
  Python: `"""[\\s\\S]*?(?:"""|$)|'''[\\s\\S]*?(?:'''|$)|${DOUBLE}|${SINGLE}`,
  TypeScript: `${DOUBLE}|${SINGLE}|\`(?:\\\\.|[^\`\\\\])*(?:\`|$)`,
  // A single one starts a lifetime there, and isn't closed.
  Rust: `${DOUBLE}|'(?:\\\\.[^'\\n]*|[^'\\\\\\n])'`,
  JSON: DOUBLE,
};
TEXTS.JavaScript = TEXTS.Go = TEXTS.Vue = TEXTS.Svelte = TEXTS.TypeScript;
const NUMBER = "(?<![\\w$])(?:0[xX][\\da-fA-F_]+|0[bB][01_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)[\\w%]*";

const made = new Map<string, RegExp>();
function rule(language: string) {
  let r = made.get(language);
  if (!r) made.set(language, (r = new RegExp(`(?<note>${NOTES[language] ?? SLASHES})|(?<text>${TEXTS[language] ?? `${DOUBLE}|${SINGLE}`})|(?<number>${NUMBER})|(?<word>[\\p{L}_$@][\\p{L}\\d_$]*)`, "gu")));
  return r;
}

/** An agent's word for a language, or the name of a file it's from. */
export function languageOf(said = "", code = "") {
  const low = said.toLowerCase();
  const known = KNOWN.get(low) ?? KNOWN.get(low.split(/[\\/]/).pop()!.split(".").pop()!);
  if (known) return known;
  if (said) return said.length > 1 ? said[0].toUpperCase() + said.slice(1) : said;
  const lines = code.split("\n", 60).filter((l) => l.trim());
  // These are the ones that often come without a name.
  if (lines.length > 2 && /\b(?:[er]?[abcd]x|r\d{1,2}|[er]?[sb]p|xmm\d+)\b/i.test(code) && lines.filter((l) => /^\s*(?:mov\w*|push\w*|pop\w*|lea|call|ret|jmp|j[a-z]{1,2}|cmp|test|xor|and|or|add|sub|nop|int3?|[\w.]+:)(?:\s|$)/i.test(l)).length > lines.length * 0.6) return "Assembly";
  if (/^@@ -\d/m.test(code)) return "Diff";
  return "";
}

/** Code this long is shown as it is. */
const LONGEST = 60_000;

export function pieces(code: string, language: string): Piece[] {
  if (!code || code.length > LONGEST || PLAIN.has(language) || !(language in NAMES)) return [{ text: code }];
  const out: Piece[] = [];
  const put = (text: string, kind?: Kind) => {
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text;
    else if (text) out.push({ text, kind });
  };
  if (language === "Diff") {
    for (const line of code.split(/(?<=\n)/)) put(line, /^(?:\+\+\+|---|@@|diff |index )/.test(line) ? "note" : line[0] === "+" ? "add" : line[0] === "-" ? "cut" : undefined);
    return out;
  }
  const words = DATA.has(language) ? WORDS.Data : WORDS[language] ?? COMMON;
  let at = 0;
  for (const m of code.matchAll(rule(language))) {
    const text = m[0];
    const end = m.index + text.length;
    const before = code[m.index - 1] ?? "\n";
    const line = code.slice(code.lastIndexOf("\n", m.index - 1) + 1, m.index);
    let kind: Kind | undefined;
    if (m.groups!.note) kind = "note";
    else if (m.groups!.text) kind = DATA.has(language) && /^\s*:/.test(code.slice(end, end + 20)) ? "name" : "text";
    else if (m.groups!.number) kind = "number";
    else if (MARKUP.has(language) && (before === "<" || (before === "/" && code[m.index - 2] === "<"))) kind = "word";
    else if (MARKUP.has(language) && code[end] === "=") kind = "name";
    else if (language === "Assembly") kind = !line.trim() ? (code[end] === ":" ? "name" : "word") : undefined;
    else if (DATA.has(language) && !line.replace(/[-\s]/g, "") && /^[\w.-]*\s*[:=]/.test(code.slice(end, end + 80))) kind = "name";
    else if (before !== "." && words.has(ANY_CASE.has(language) ? text.toLowerCase() : text)) kind = "word";
    else if (code[end] === "(") kind = "name";
    put(code.slice(at, m.index));
    put(text, kind);
    at = end;
  }
  put(code.slice(at));
  return out;
}
