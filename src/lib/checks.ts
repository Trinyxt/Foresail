/** A project's own checks: Foresail runs them when an agent has changed files, so only failures cost tokens. */
import { lastAsk } from "./helpers";
import { insideOf } from "./places";
import { partsOf } from "./spaces";
import type { Item, Thread } from "./types";

export type Check = Extract<Item, { kind: "shell" }>;

/** The checks of each folder a chat works in. `where` is only there for ones it doesn't start in. */
export const checksOf = (thread: Thread | undefined) => (thread ? partsOf(thread) : []).flatMap((p, i) => (p.project?.checks?.trim() ? [{ command: p.project.checks.trim(), path: p.path, where: i ? p.path : undefined }] : []));

const oneLine = (command: string) => command.split("\n").map((l) => l.trim()).filter(Boolean).join(" && ");

/** The last run of the checks since your last message. */
export const lastCheck = (items: Item[]) => items.slice(lastAsk(items) + 1).findLast((i): i is Check => i.kind === "shell" && !!i.check);

const BAD = /error|fail|✖|✗|✕|×|not ok|panicked|exception|traceback|assert|expected|received|actual|undefined|cannot|warning: unused/i;
/** Lines that name an error only to say there were none, or that passed. */
const FINE = /\b(0|no) (errors?|fail(ed|ures?|ing)?)\b|(errors?|fail(ed|ures?|ing)?)[: ]+0\b|^\s*(✓|✔|√|ok\b|PASS\b)|\.\.\. ok$/i;

/** The part of a long output that says what's wrong: the lines about failures with what follows them, and how it ended. */
export function brief(output: string, most = 6000) {
  const text = output.trim();
  if (text.length <= most) return text;
  const lines = text.split("\n").map((l) => (l.length > 400 ? `${l.slice(0, 400)}…` : l));
  const keep = new Set<number>();
  let room = most;
  const take = (n: number) => {
    if (n < 0 || n >= lines.length || keep.has(n) || lines[n].length + 1 > room) return;
    keep.add(n);
    room -= lines[n].length + 1;
  };
  // Most runners end with a summary.
  for (let n = lines.length - 1; n >= 0 && room > most * 0.65; n--) take(n);
  for (let n = 0; n < lines.length && room > 80; n++) {
    if (!BAD.test(lines[n]) || FINE.test(lines[n])) continue;
    for (let m = n - 1; m <= n + 6; m++) if (!FINE.test(lines[m] ?? "")) take(m);
  }
  let last = -1;
  return [...keep].sort((a, b) => a - b).flatMap((n) => {
    const gap = n > last + 1;
    last = n;
    return gap ? ["…", lines[n]] : [lines[n]];
  }).join("\n");
}

/** Goes with a request, so the agent doesn't spend tokens on what's about to be done for it. */
export const checksNote = (all: { command: string; path: string }[]) =>
  all.length === 1
    ? `\n\n(If you change files, \`${oneLine(all[0].command)}\` runs by itself when you finish, and you're told if it fails. So don't run it, or parts of it, yourself.)`
    : `\n\n(If you change files in one of these folders, its checks run by themselves when you finish, and you're told if they fail. So don't run them, or parts of them, yourself.\n${all.map((c) => `- ${insideOf(c.path)}: \`${oneLine(c.command)}\``).join("\n")})`;

const at = ({ where }: Check) => (where ? ` in ${insideOf(where)}` : "");

export const fixChecks = (check: Check) => `I ran the project's checks${at(check)} after your changes, and they failed:

$ ${oneLine(check.command)}
${brief(check.output)}

Fix what your changes broke, then finish with a short summary. If something the checks need isn't installed here, install it. If a failure has nothing to do with your changes, leave it and say so. The checks run again when you finish, so don't run them, or single tests, yourself.`;

/** For the next message, when the agent hasn't been told yet. */
export const failedNote = (check: Check) => `After your last changes, I ran the project's checks${at(check)} and they failed:\n\n$ ${oneLine(check.command)}\n${brief(check.output)}\n\n`;

/** For the team's checker. */
export const checksResult = (check: Check) => `I've already run the project's checks${at(check)} on this, with \`${oneLine(check.command)}\`. ${check.state === "done" ? "They pass, so don't run them again. Look at what they can't tell." : `They fail, so don't run them again just to see that:\n${brief(check.output, 4000)}`}`;

/** The command itself couldn't be found, which no agent can fix by changing the project. */
export const mistyped = (command: string, output: string) => {
  const name = (/'"?([^'"]+)"?' is not recognized as an internal or external command/.exec(output) ?? /(?:^|\s)([^\s:]+): (?:command )?not found/m.exec(output))?.[1];
  return !!name && command.split(/\s*(?:&&|\n)\s*/).some((c) => c.trim().replace(/^"/, "").startsWith(name));
};
