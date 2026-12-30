import { ArrowUp, Check, Stop } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { answerQuestion, readQuestions } from "../lib/adapters";
import { winOf } from "../lib/frames";
import { runOf } from "../lib/runner";
import type { Item } from "../lib/types";
import { Button, IconButton } from "./ui";

interface Draft { at: number; picked: Record<string, string[]>; own: Record<string, string> }
/** Kept while you look at another chat. */
const drafts = new Map<string, Draft>();

/** How long the keyboard has to be quiet first, so what you were typing in the message box doesn't pick an answer. */
const CALM = 600;

/** What the agent wants to know, in place of the message box until it's answered. */
export function Asking({ item, threadId, active, onStop }: { item: Extract<Item, { kind: "question" }>; threadId: string; active: boolean; onStop: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => drafts.get(item.id) ?? { at: 0, picked: {}, own: {} });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const calm = useRef(Date.now() + CALM);
  const questions = readQuestions(item.input);
  const at = Math.min(draft.at, questions.length - 1);
  const q = questions[at];
  const last = at === questions.length - 1;

  const change = (next: Draft) => {
    drafts.set(item.id, next);
    setDraft(next);
  };

  useEffect(() => {
    const el = root.current!;
    const { activeElement, body } = winOf(el).document;
    // Not when you're busy somewhere else. The message box has just gone, though it may not have let go yet.
    if (!active || (activeElement && activeElement !== body && !el.parentElement!.contains(activeElement))) return;
    (el.querySelector<HTMLElement>("[data-option][aria-checked=true]") ?? el.querySelector<HTMLElement>("[data-option]"))?.focus({ preventScroll: true });
  }, [at, active]);

  if (!q) return null;
  const picked = draft.picked[q.question] ?? [];
  const own = draft.own[q.question] ?? "";
  const answered = picked.length > 0 || !!own.trim();

  const go = async (next: Draft) => {
    if (busy) return;
    if (!last) return change({ ...next, at: at + 1 });
    change(next);
    setBusy(true);
    const answers = Object.fromEntries(questions.flatMap(({ question }) => {
      const all = [...(next.picked[question] ?? []), next.own[question]?.trim()].filter(Boolean).join(", ");
      return all ? [[question, all]] : [];
    }));
    try {
      await answerQuestion(runOf(threadId), threadId, item, answers);
      drafts.delete(item.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const pick = (label: string) => {
    if (q.multiSelect) return change({ ...draft, picked: { ...draft.picked, [q.question]: picked.includes(label) ? picked.filter((x) => x !== label) : [...picked, label] } });
    go({ ...draft, picked: { ...draft.picked, [q.question]: [label] }, own: { ...draft.own, [q.question]: "" } });
  };
  const skip = () => go({ ...draft, picked: { ...draft.picked, [q.question]: [] }, own: { ...draft.own, [q.question]: "" } });

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (now < calm.current && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== "Tab") {
      calm.current = now + CALM;
      e.stopPropagation();
      return e.preventDefault();
    }
    const typing = e.target instanceof winOf(root.current).HTMLInputElement;
    const all = [...root.current!.querySelectorAll<HTMLElement>("[data-option]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const from = all.indexOf(e.target as HTMLElement);
      all[from < 0 ? 0 : (from + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    } else if (typing) {
      if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (answered) go(draft);
    } else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
      const n = +e.key - 1;
      if (n > q.options.length) return;
      e.preventDefault();
      // Otherwise it would also land in the box, as anything else you type does.
      e.stopPropagation();
      if (n === q.options.length) all.at(-1)?.focus();
      else pick(q.options[n].label);
    }
  };

  const badge = (n: number, on: boolean) => <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-md text-[13px] tabular-nums ${on ? "bg-accent text-on-accent" : "bg-ink/8 text-soft"}`}>{on ? <Check size={13} weight="bold" /> : n}</span>;
  return (
    <motion.div ref={root} data-asking role="group" aria-label="The agent has a question" onKeyDown={keys} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }} className="relative z-10 rounded-2xl bg-raised p-2 shadow-lift ring-1 ring-line">
      <div className="flex items-start gap-2 pt-2 pr-1 pb-2 pl-3">
        <p id={`asked-${item.id}`} className="min-w-0 flex-1 leading-snug font-semibold break-words select-text">{q.question}</p>
        {questions.length > 1 && <span className="shrink-0 text-[13px] leading-6 text-soft tabular-nums">{at + 1} of {questions.length}</span>}
      </div>
      <div key={at} role={q.multiSelect ? "group" : "radiogroup"} aria-labelledby={`asked-${item.id}`} className="max-h-[42vh] overflow-y-auto">
        {q.options.map((o, i) => {
          const on = picked.includes(o.label);
          return (
            <button key={o.label} type="button" data-option role={q.multiSelect ? "checkbox" : "radio"} aria-checked={on} disabled={busy} onClick={() => pick(o.label)} className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-ink/5 focus-visible:bg-ink/8 aria-checked:bg-ink/8">
              {badge(i + 1, on)}
              <span className="min-w-0 pt-0.5 break-words"><span className="font-medium">{o.label}</span>{o.description && <span className="mt-0.5 block leading-snug text-soft">{o.description}</span>}</span>
            </button>
          );
        })}
        <label className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm focus-within:bg-ink/8 hover:bg-ink/5">
          {badge(q.options.length + 1, !!own.trim())}
          <input data-option value={own} disabled={busy} aria-label="Something else" placeholder="Something else" onChange={(e) => change({ ...draft, own: { ...draft.own, [q.question]: e.target.value }, ...(!q.multiSelect && { picked: { ...draft.picked, [q.question]: [] } }) })} className="h-6 min-w-0 flex-1 bg-transparent outline-none placeholder:text-soft select-text" />
        </label>
      </div>
      <div className="mt-1 flex items-center gap-2 pt-1 pr-1 pb-1 pl-1">
        <IconButton label="Stop the agent" onClick={onStop}><Stop size={15} weight="fill" /></IconButton>
        <p role={error ? "alert" : undefined} className={`min-w-0 flex-1 text-[13px] ${error ? "text-cut" : "text-soft"}`}>{error || (q.multiSelect ? "Pick as many as you like" : "")}</p>
        {at > 0 && <Button disabled={busy} onClick={() => change({ ...draft, at: at - 1 })}>Back</Button>}
        <Button disabled={busy} title="The agent decides this itself" onClick={skip}>Skip</Button>
        <Button solid disabled={!answered || busy} onClick={() => go(draft)}>{last ? <span className="flex items-center gap-1.5">Answer <ArrowUp size={14} weight="bold" /></span> : "Next"}</Button>
      </div>
    </motion.div>
  );
}
