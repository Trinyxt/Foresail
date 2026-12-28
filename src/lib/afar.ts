/** Work on another computer, for agents that stay on this one. Nothing has to be installed over there. */
import { asksItself, mayI, type Caller, type OwnTool } from "./bridge";
import { native } from "./native";
import { isRemote, onHost, placeOf } from "./places";
import { threadById, uid, useStore } from "./store";

export const isAfar = isRemote;

/** Claude's own tools that make sense when the files are somewhere else. The rest would only find an empty folder here. */
export const CLAUDE_KEEPS = ["WebFetch", "WebSearch", "AskUserQuestion", "EnterPlanMode", "ExitPlanMode", "Agent", "Task", "TaskCreate", "TaskGet", "TaskList", "TaskUpdate", "TaskOutput", "TaskStop", "TodoWrite", "Skill", "SendMessage", "ToolSearch"];

export function afarNote(cwd: string) {
  const { host, folder } = placeOf(cwd)!;
  return `The project is on another computer, ${host}, in ${folder}. You run on the user's own PC, in an empty folder that isn't part of it. Reach the project only with the foresail tools: run_command, read_file, write_file, edit_file and search_files. Paths are the ones on ${host}, and relative ones start in ${folder}. If there's an AGENTS.md or CLAUDE.md in that folder, read it before you start.`;
}

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const cwdOf = (by: Caller) => threadById(by.threadId)?.cwd ?? "";

/** A path as an agent writes it, in full. */
function whole(path: string, cwd: string) {
  const { host, folder } = placeOf(cwd)!;
  const home = useStore.getState().hosts[host]?.home;
  if (path.includes("\0")) throw new Error("That isn't a path.");
  if (home && (path === "~" || path.startsWith("~/"))) return home + path.slice(1);
  return path.startsWith("/") ? path : `${folder.replace(/\/$/, "")}/${path.replace(/^\.\//, "")}`;
}

/** Commands that are still going, by the run and request they belong to. */
const going = new Map<string, { run: string; call: string; cwd: string }>();

async function go(by: Caller, call: string, script: string, { input = null, limit = 60 }: { input?: string | null; limit?: number } = {}) {
  const cwd = cwdOf(by);
  const id = uid();
  going.set(id, { run: by.run, call, cwd });
  try {
    return await native.sshRun(id, cwd, script, input, limit);
  } finally {
    going.delete(id);
  }
}

/** Stops what a run has going over there, or only one thing it asked for. */
export function stopAfar(run: string, call?: string) {
  for (const [id, g] of going) if (g.run === run && (!call || g.call === call)) (going.delete(id), native.sshStop(id, g.cwd).catch(() => {}));
}

const done = async (what: Promise<{ code: number | null; out: string }>, else_: string) => {
  const { code, out } = await what;
  if (code !== 0) throw new Error(out.trim() || else_);
  return out;
};

async function read(by: Caller, path: string) {
  const { host } = placeOf(cwdOf(by))!;
  const bytes = Uint8Array.from(atob(await native.readUpload(onHost(host, whole(path, cwdOf(by))))), (c) => c.charCodeAt(0));
  try {
    if (bytes.includes(0)) throw 0;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${path} isn't a text file.`);
  }
}

/** Written next to it first, so a connection that drops halfway can't leave half a file. */
const write = (by: Caller, call: string, path: string, text: string) => {
  const file = quote(whole(path, cwdOf(by)));
  const size = new TextEncoder().encode(text).length;
  return done(go(by, call, `f=${file}; mkdir -p -- "$(dirname -- "$f")" && t=$(mktemp "$(dirname -- "$f")/.foresail-XXXXXX") || exit 1
trap 'rm -f -- "$t"' EXIT
cat > "$t" && [ "$(wc -c < "$t")" -eq ${size} ] || { echo "It didn't arrive in one piece, so nothing was changed."; exit 1; }
cat -- "$t" > "$f"`, { input: text, limit: 120 }), `Couldn't write ${path}.`);
};

/** Agents that can't ask do it through the app. "Ask first" covers edits too. */
async function allow(by: Caller, edits: boolean, tool: string, label: string, detail: string, input: unknown) {
  const mode = threadById(by.threadId)?.mode;
  if (asksItself(by.agent) || mode === "full" || (edits && mode !== "ask")) return;
  if (!(await mayI(by, tool, label, detail, input))) throw new Error("The user said no to this. Ask what they would prefer.");
}

const PATH = { type: "string" };
/** The most of a file that's read at once. */
const LINES = 2000;

/** Whether two edits of one file could trip over each other. They wait for one another. */
let writing: Promise<unknown> = Promise.resolve();
const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
  const next = writing.then(job, job);
  writing = next.catch(() => {});
  return next;
};

export const AFAR: OwnTool[] = [
  {
    name: "run_command",
    hint: "Runs a shell command on the project's computer, in the project's folder each time. Gives back what it printed and its exit code. To leave something running, use: nohup command > file.log 2>&1 &",
    takes: { command: { type: "string" }, timeout: { type: "number", description: "Seconds before it's stopped. 120 if left out, 1800 at most." } },
    needs: ["command"],
    async run({ command, timeout }, by, call) {
      await allow(by, false, "run_command", "Run", command, { command });
      const limit = Math.min(1800, Math.max(1, Number(timeout) || 120));
      const { code, out } = await go(by, call, command, { limit });
      return `${out.trimEnd() || "(It printed nothing.)"}\n\n${code === null ? `Stopped after ${limit} seconds, because it wasn't done.` : `Exit code ${code}`}`;
    },
  },
  {
    name: "read_file",
    hint: `Reads a text file on the project's computer, with line numbers. ${LINES} lines at a time.`,
    takes: { path: PATH, from: { type: "number", description: "First line to read. 1 if left out." }, lines: { type: "number" } },
    needs: ["path"],
    reads: true,
    async run({ path, from, lines }, by) {
      const all = (await read(by, path)).replace(/\r?\n$/, "").split(/\r?\n/);
      const start = Math.max(1, Math.floor(Number(from) || 1));
      const some = all.slice(start - 1, start - 1 + Math.min(LINES, Math.max(1, Number(lines) || LINES)));
      const left = all.length - (start - 1 + some.length);
      return some.map((l, i) => `${start + i}\t${l.length > 2000 ? `${l.slice(0, 2000)}…` : l}`).join("\n").slice(0, 100_000) + (left > 0 ? `\n\n(${left} more lines)` : "") || "(The file is empty.)";
    },
  },
  {
    name: "write_file",
    hint: "Writes a whole text file on the project's computer, and replaces what was there. Use edit_file to change part of one.",
    takes: { path: PATH, content: { type: "string" } },
    needs: ["path", "content"],
    async run({ path, content }, by, call) {
      await allow(by, true, "write_file", "Write", path, { path, content });
      await inTurn(() => write(by, call, path, content));
      return `Wrote ${path}.`;
    },
  },
  {
    name: "edit_file",
    hint: "Replaces text in a file on the project's computer. old_text has to be exactly what's there, without line numbers, and appear only once unless all is true.",
    takes: { path: PATH, old_text: { type: "string" }, new_text: { type: "string" }, all: { type: "boolean" } },
    needs: ["path", "old_text", "new_text"],
    async run({ path, old_text, new_text, all }, by, call) {
      await allow(by, true, "edit_file", "Edit", path, { path, old_text, new_text });
      return inTurn(async () => {
        const before = await read(by, path);
        const crlf = before.includes("\r\n") && !old_text.includes("\r\n");
        const same = (t: string) => (crlf ? t.replace(/\r?\n/g, "\r\n") : t);
        const parts = before.split(same(old_text));
        if (parts.length === 1) throw new Error(`That text isn't in ${path}. Read the file again and copy it exactly.`);
        if (parts.length > 2 && !all) throw new Error(`That text is in ${path} ${parts.length - 1} times. Add more of what's around it, or set all to true.`);
        await write(by, call, path, parts.join(same(new_text)));
        return `Changed ${path}${parts.length > 2 ? ` in ${parts.length - 1} places` : ""}.`;
      });
    },
  },
  {
    name: "search_files",
    hint: "Finds lines in the project's files that match a regular expression, or with an empty pattern, lists the files. Skips what git ignores.",
    takes: { pattern: { type: "string" }, path: { type: "string", description: "Folder or file to look in. The project's folder if left out." }, files: { type: "string", description: "Only files with names like this, such as *.ts" } },
    reads: true,
    async run({ pattern = "", path = ".", files = "" }, by, call) {
      const at = quote(whole(String(path), cwdOf(by)));
      const only = files ? quote(String(files)) : "";
      const list = `if [ -d ${at} ]; then cd -- ${at} && { git ls-files --cached --others --exclude-standard 2>/dev/null || find . \\( -name node_modules -o -name .git -o -name target -o -name venv \\) -prune -o -type f -print; }; else printf '%s\\n' ${at}; fi`;
      const names = only ? `{ ${list}; } | while IFS= read -r f; do case "\${f##*/}" in ${String(files).replace(/[^\w.*?[\]-]/g, "\\$&")}) printf '%s\\n' "$f";; esac; done` : `{ ${list}; }`;
      const script = pattern
        ? `[ -d ${at} ] && cd -- ${at}\n${names} | tr '\\n' '\\0' | xargs -0 grep -nHIE -e ${quote(String(pattern))} -- 2>/dev/null | cut -c1-400 | head -n 200; true`
        : `${names} | head -n 1000`;
      return (await done(go(by, call, script), `Couldn't look in ${path}.`)).trimEnd() || "Nothing found.";
    },
  },
];
