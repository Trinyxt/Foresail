/** The hand-offs when a task goes through three models: one plans, one codes, one checks. */
import { everyStep, lastAsk } from "./helpers";
import { isAgy } from "./agy";
import type { Agent, Item, Team, TeamRole } from "./types";

/** Whether an agent can take part: its model can be picked, and it says when it has finished or failed. */
export const canTeam = (a: Agent) => a.driver !== "text" || isAgy(a);

export const ROLES: { id: TeamRole; name: string; hint: string }[] = [
  { id: "plan", name: "Plans", hint: "Looks into it and writes the plan" },
  { id: "code", name: "Codes", hint: "Carries out the plan" },
  { id: "check", name: "Checks", hint: "Tests the result, starting fresh" },
];

export const DEFAULT_TEAM: Team = { plan: { model: "opus", effort: "" }, code: { model: "haiku", effort: "" }, check: { model: "sonnet", effort: "" }, fixes: 2 };

/** Who does a job. Claude, unless another agent was picked. */
export const roleAgent = (team: Team, role: TeamRole, agents: Agent[]) => agents.find((a) => a.id === team[role].agentId) ?? agents.find((a) => a.driver === "claude");

/** Tools a role goes without, whatever the thread allows. Only the coder may change files. */
export const BLOCKED: Record<TeamRole, string[]> = {
  plan: ["ExitPlanMode", "Edit", "Write", "NotebookEdit"],
  code: [],
  check: ["Edit", "Write", "NotebookEdit"],
};

export const planPrompt = (request: string) => `${request}

---
You are the planner in a team of three. Look into what this needs, then write a plan that a different, faster model will carry out: which files, what to change in each, the tricky parts, and how to tell that it works. Give the plan as your reply. Don't change anything yourself.
If nothing needs changing or running, such as for a question, just answer it, and end with this on a line of its own:
[no changes needed]`;

export const CODE_PROMPT = `The plan above is ready. You are the coder now: carry it out completely, and run the checks it asks for. You can change files, whatever was said about that before. If the plan turns out to be wrong somewhere, do what the request needs and say what you did differently. Finish with a short summary.`;

/** For a coder that wasn't there for the planning. */
export const handOver = (request: string, plan: string) => `You are the coder in a team of three. Another model looked into this request and wrote the plan below. Carry it out completely in the current folder, and run the checks it asks for. If the plan turns out to be wrong somewhere, do what the request needs and say what you did differently. Finish with a short summary.

The request:
${request}

The plan:
${plan}`;

export const checkPrompt = (request: string, plan: string, files: string[], before: string, lines = "", checks = "", away = false) => `You are the checker in a team of three. Another model just did the work below. Find out whether it's really right: read the changed files, and run the project's tests or try the result where you can. Report real problems only, not matters of taste. Don't change any project files.

The request:
${request}

The plan:
${plan}

${files.length ? `Files that changed:\n${files.map((f) => `- ${f}`).join("\n")}${lines && `\n\nWhat changed in them:\n\n${lines}`}` : away ? "Find out what changed yourself, such as with git." : "No changed files were found."}
${checks && `\n${checks}\n`}${before ? `\nAn earlier check found these problems, which should be fixed now:\n${before}\n` : ""}
Reply with what you checked and what you found, briefly. If you couldn't check something, say so. End with one of these on a line of its own:
[verdict: pass]
[verdict: problems]
[verdict: unclear] (only if you couldn't find out whether it works)`;

export const fixPrompt = (report: string) => `A separate model checked your work and found problems:

${report}

Fix them, then finish with a short summary. If one of them isn't really a problem, leave it and say why.`;

const MARK = /\n*[*_\`]*\[(no changes needed|verdict: (?:pass|problems|unclear))\][*_\`]*\s*$/i;

/** Splits what a role wrote from the mark it ends with. */
export function readMark(text: string) {
  const mark = MARK.exec(text)?.[1].toLowerCase();
  return { text: text.replace(MARK, ""), mark: mark?.replace("verdict: ", "") as "no changes needed" | "pass" | "problems" | "unclear" | undefined };
}

export const textOf = (items: Item[]) => items.flatMap((i) => (i.kind === "text" ? [i.text] : [])).join("\n\n");

export const changedFiles = (items: Item[]) => [...new Set(everyStep(items).flatMap((i) => (i.kind === "tool" && i.state === "done" && (i.label === "Edit" || i.label === "Write") ? [i.detail] : [])))];

/** What the rest of the team said last time, for the agent the next message goes to: they work outside its conversation. */
export function teamNotes(items: Item[], agentId: string | undefined) {
  const since = items.slice(lastAsk(items) + 1);
  const said = (role: TeamRole) => {
    const at = since.findLastIndex((i) => i.kind === "step" && i.role === role);
    const step = since[at];
    if (step?.kind !== "step" || (role === "code" && (step.agentId ?? agentId) === agentId)) return "";
    const next = since.findIndex((i, n) => n > at && i.kind === "step");
    return textOf(since.slice(at, next < 0 ? undefined : next));
  };
  const code = said("code");
  const check = said("check");
  return (code ? `Another model carried out the last plan and reported:\n\n${code}\n\n---\n\n` : "") + (check ? `After that work, a separate model checked it and reported:\n\n${check}\n\n---\n\n` : "");
}
