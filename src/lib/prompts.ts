import type { Message } from "./types";

/** What a goal's reply says, on a line of its own, once there's nothing left to do. */
const DONE = /^[ \t`*]*\$stopgoal[`*. \t]*$/im;
export const reached = (text: string) => DONE.test(text);
/** The reply without that line, which means nothing to a reader. */
export const withoutMark = (text: string) => text.replace(new RegExp(DONE.source, "gim"), "").trimEnd();

/** Commands that are really a longer message. Null for anything else. */
export function expand(text: string, rounds = 20): Message | null {
  const [, name, rest = ""] = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim()) ?? [];
  const about = rest.trim();
  const display = `/${name}${about && ` ${about}`}`;
  switch (name) {
    case "goal":
      return about
        ? {
            text: `${about}\n\n---\nGoal mode is on. You will automatically be asked to carry on until you finish.\nWork thoroughly: implement, look it over, run the tests and checks, and fix any problems.\nOnly when the whole goal is done and verified, write $stopgoal on a line of its own. Don't write that line before then. If you can't get any further without me, say what you need and write the line too.`,
            display,
            goal: { task: about, round: 1, most: rounds },
          }
        : null;
    case "swarm":
      return about
        ? {
            display,
            text: `Run this as a swarm: lots of subagents working at the same time, with you leading them.

1. Look around just enough to split the task into many small parts that don't need each other's results.
2. Start one subagent for each part, as many at once as you can, in one go. Use 10 to 30 when there are that many parts, or however many the task below asks for. Don't make up work just to use more.
3. Tell each one everything it needs, since it may not have seen this conversation: its part, the files that are its own, and what to report. Two subagents must never change the same file.
4. If only so many can run at once, start the next as soon as one finishes. Parts that build on others come in a later round.
5. When the parts are in, have more subagents check the work, and fix what they find.

Leave the parts to the subagents instead of doing them yourself. End with a short summary of what was done and anything that's left.

The task: ${about}`,
          }
        : null;
    case "review":
      return { display, text: `Do a concise, rigorous code review. ${about ? `Focus on: ${about}` : "Review the current git diff and any uncommitted changes."}\n\nReport real bugs, edge cases, security issues and regressions only, not style. For each one, give file:line, the problem and a concrete fix. Do not change any files.` };
    case "grill-me":
      return { display, text: `Before writing any code, interview me about ${about || "the task we are about to work on"}. Ask the sharpest questions needed to settle unclear requirements, edge cases and design decisions. Wait for my answers before changing anything.` };
    case "commit":
      return { display, text: about ? `Look at git status and git diff, then stage and commit the changes with this commit message: ${about}` : "Look at git status and git diff, write a concise commit message, then stage and commit the changes." };
    case "pr":
      return { display, text: `Look at this branch's commits and its diff against the base branch, then create a pull request with gh pr create${about ? ` and this title: ${about}` : ", with a concise title and summary"}.` };
    case "compact":
      return { display, text: "Summarise our conversation so far as a compact checkpoint: the goal, key decisions, files changed, where things stand and what comes next. Keep it short, so we can carry on from it." };
    default:
      return null;
  }
}

/** The message that keeps a goal going. */
export function nextRound({ task, round, most }: NonNullable<Message["goal"]>): Message {
  const now = round + 1;
  return {
    text: `Goal mode, round ${now}${most ? ` of ${most}` : ""}: you haven't written $stopgoal yet, so the goal isn't finished.\n\nThe goal: ${task}\n\nCarry on: check how far you've got, run the tests and checks and fix what's left. Write $stopgoal on a line of its own only once all of it is done and verified, or if you can't get any further without me.`,
    display: `Carry on with the goal (round ${now}${most ? ` of ${most}` : ""})`,
    goal: { task, round: now, most },
  };
}
