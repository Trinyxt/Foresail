/** Lets agents without a way of their own ask the person something, with answers to pick from. */
import type { Caller, OwnTool } from "./bridge";
import { addItem, patchItem, patchThread, uid } from "./store";
import type { Agent, Item, Question, TeamRole } from "./types";

type Json = any;

export const ASK_USER = "ask_user";

/** Claude Code brings its own. Someone who only writes or checks code has nothing to decide with you. */
export const canAsk = (agent: Agent | undefined, role?: TeamRole) => !!agent && agent.driver !== "claude" && (!role || role === "plan");

export const askNote = `When only the user can settle something that changes what you do next, ask with the ${ASK_USER} tool, which shows them a menu to pick from. Do that by yourself instead of guessing or ending with a list of questions. Look up what you can find out, and decide small things yourself.`;

/** What an agent hears about a question that was passed over. */
const SKIPPED = "(Skipped. Use your own judgement, and say what you went with.)";
/** Every question gets an answer, so the agent knows which ones were left to it. */
export const withSkipped = (questions: Question[], answers: Record<string, string>) => Object.fromEntries(questions.map((q) => [q.question, answers[q.question]?.trim() || SKIPPED]));

const open = new Map<string, { run: string; call: string; questions: Question[]; say: (answer: string) => void; fail: (why: Error) => void }>();

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function read(given: Json): Question[] {
  if (!Array.isArray(given) || !given.length || given.length > 4) throw new Error("Ask one to four questions at a time.");
  const questions = given.map((q: Json): Question => {
    const options = (Array.isArray(q?.options) ? q.options : []).map((o: Json) => (typeof o === "string" ? { label: o.trim() } : { label: text(o?.label), ...(text(o?.description) && { description: text(o.description) }) })).filter((o: { label: string }) => o.label);
    if (!text(q?.question)) throw new Error("Every question needs its text in \"question\".");
    if (options.length < 2 || options.length > 6 || new Set(options.map((o: { label: string }) => o.label)).size < options.length) throw new Error("Every question needs two to six different options.");
    return { question: text(q.question), multiSelect: q.several === true, options };
  });
  if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Two of the questions are the same.");
  return questions;
}

export const ASK: OwnTool = {
  name: ASK_USER,
  hint: "Asks the user something and waits for the answer. They pick from your options, type an answer of their own, or skip it. Put the option you'd go with first.",
  takes: {
    questions: {
      type: "array",
      description: "One to four",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          options: { type: "array", description: "Two to six. Leave out \"other\", they always get that.", items: { type: "object", properties: { label: { type: "string", description: "A few words" }, description: { type: "string", description: "What picking it means" } }, required: ["label"] } },
          several: { type: "boolean", description: "More than one can be picked" },
        },
        required: ["question", "options"],
      },
    },
  },
  needs: ["questions"],
  reads: true,
  run({ questions: given }, by: Caller, call) {
    const questions = read(given);
    const id = uid();
    addItem(by.threadId, { id, kind: "question", input: { questions }, state: "open" });
    patchThread(by.threadId, () => ({ status: "waiting" }));
    return new Promise<string>((say, fail) => open.set(id, { run: by.run, call, questions, say, fail }));
  },
};

/** Several things can be asked at once, so answering one can leave others waiting. */
const settle = (threadId: string, id: string, change: Partial<Extract<Item, { kind: "question" }>>) => {
  patchItem(threadId, (i) => i.id === id, (i) => ({ ...i, ...change }) as Item);
  patchThread(threadId, (t) => ({ status: t.items.some((i) => (i.kind === "ask" || i.kind === "question") && i.state === "open") ? "waiting" : "working" }));
};

/** Answers one of these. False when the agent asked in its own way. */
export function answerAsked(threadId: string, id: string, answers: Record<string, string>) {
  const one = open.get(id);
  if (!one) return false;
  open.delete(id);
  settle(threadId, id, { state: "answered", answers });
  one.say(Object.entries(withSkipped(one.questions, answers)).map(([q, a]) => `${q}\n${a}`).join("\n\n"));
  return true;
}

/** The agent stopped waiting for these: all of a run's, or those of one call. */
export function dropAsked(run: string, threadId: string, call?: string) {
  for (const [id, one] of open) {
    if (one.run !== run || (call && one.call !== call)) continue;
    open.delete(id);
    // When the whole run is over, that's tidied up along with everything else.
    if (call) settle(threadId, id, { state: "expired" });
    one.fail(new Error("Nobody answered."));
  }
}
