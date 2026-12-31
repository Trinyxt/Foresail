/** Everything that can show in a conversation. */
import { CaretRight } from "@phosphor-icons/react";
import { memo, useState, type ReactNode } from "react";
import type { Question } from "../lib/types";
import type { More, Slim } from "../lib/wire";
import { look, usePhone } from "./link";
import { count, files, go, PLAIN, Problem, said, SMALL, SOLID, took, useAnswer, useCan, Words } from "./parts";

const DOING: Record<string, [string, string]> = { plan: ["Planning", "Planned"], code: ["Coding", "Coded"], check: ["Checking", "Checked"], fix: ["Fixing", "Fixed"] };
const VERDICT: Record<string, string> = { pass: "No problems found", problems: "Found problems", unclear: "Couldn't tell if it's right" };
const BLOCK = "overflow-auto rounded-lg bg-sunk px-3 py-2.5 font-mono text-[13px] whitespace-pre-wrap select-text wrap-anywhere";

export const Shown = memo(function Shown({ item: i, chat }: { item: Slim; chat: string }) {
  switch (i.kind) {
    case "user":
      if (i.note) return <Fold label={i.note} peek={i.text.slice(i.skip)}><Words text={i.text.slice(i.skip)} /></Fold>;
      return (
        <div className="ml-6 rounded-xl bg-raised px-4 py-3 ring-1 ring-line">
          <Words text={i.text} typed />
          {i.files && (i.shots ? <Attached names={i.files} shots={i.shots} chat={chat} item={i.id} spaced={!!i.text} /> : <p className={`text-sm text-soft wrap-anywhere ${i.text ? "mt-2" : ""}`}>With {i.files.join(", ")}</p>)}
        </div>
      );
    case "text": return <Words text={i.text} />;
    case "thinking": return i.text.trim() ? <Fold label={i.live ? "Thinking" : "Thought"} peek={i.live ? i.text.trim().split("\n").at(-1)! : i.text}><Words text={i.text} /></Fold> : null;
    case "tool": return <Tool item={i} chat={chat} />;
    case "helper": return <Subagent item={i} chat={chat} />;
    case "shell":
      return <div className="text-sm"><p className="font-mono text-[13px] wrap-anywhere">{i.command}</p>{i.output && <pre className={`mt-2 max-h-60 ${BLOCK}`}>{i.output}</pre>}</div>;
    case "ask": return <Ask item={i} chat={chat} />;
    case "question": return <Questions item={i} chat={chat} />;
    case "error": return <p role="alert" className="rounded-xl px-4 py-3 text-sm whitespace-pre-wrap text-cut ring-1 ring-cut/50 select-text wrap-anywhere">{i.text}</p>;
    case "step": {
      const [doing, did] = DOING[i.fixing ? "fix" : i.role];
      return <p className="pt-3 text-sm text-soft"><span className="font-semibold text-ink">{i.answered ? "Answered" : i.state === "done" ? did : doing}</span> with {i.model}{i.state === "stopped" && ", not finished"}{i.verdict && <span className="block font-medium text-ink">{VERDICT[i.verdict]}</span>}</p>;
    }
    case "undo": return <p className="text-sm text-soft">{i.redo ? "Changes made again" : "Changes undone"} in {files(i.files)}</p>;
    case "kept": return <p className="text-sm text-soft">Brought into {i.project}: {files(i.files)}</p>;
    case "end": return <p className="pb-2 text-[13px] text-soft">{i.capped ? "Reached its token limit after" : i.stopped ? "You stopped this after" : "Took"} {took(i.seconds)}{i.tokens > 0 && `, ${count(i.tokens)} tokens`}</p>;
    default: return null;
  }
});

/** One line, with the rest behind it. */
export function Fold({ label, peek, failed, code, onOpen, children }: { label: string; peek?: string; failed?: boolean; code?: boolean; onOpen?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-sm">
      <button type="button" aria-expanded={open} onClick={() => (!open && onOpen?.(), setOpen(!open))} className="-my-2.5 flex min-h-11 w-full items-center gap-2 text-left text-soft">
        <span className={`shrink-0 font-medium ${failed ? "text-cut" : ""}`}>{label}</span>
        <span className={`min-w-0 flex-1 truncate ${code ? "font-mono text-[13px]" : ""}`}>{!open && peek?.replace(/[*`#]/g, "")}</span>
        <CaretRight size={12} weight="bold" className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && <div className="mt-1 border-l border-line pl-3">{children}</div>}
    </div>
  );
}

/** What came back for something that's only sent when it's looked at. */
function useLook<T>() {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const load = (what: Parameters<typeof look>[0]) => {
    setError("");
    look<T>(what).then(setData, (e) => setError(said(e)));
  };
  return { data, error, load };
}

function Tool({ item: i, chat }: { item: Slim; chat: string }) {
  const { data, error, load } = useLook<More>();
  const label = `${i.label}${i.state === "failed" ? ", failed" : ""}`;
  if (!i.more && !i.picture) return <p className="flex gap-2 text-sm text-soft"><span className={`shrink-0 font-medium ${i.state === "failed" ? "text-cut" : ""}`}>{label}</span><span className="min-w-0 truncate font-mono text-[13px] leading-5">{i.detail}</span></p>;
  return (
    <Fold label={label} failed={i.state === "failed"} peek={i.detail} code onOpen={() => i.more && load({ t: "more", id: chat, item: i.id })}>
      <div className="space-y-2">
        {(data?.detail ?? i.detail) && <p className="font-mono text-[13px] text-soft select-text wrap-anywhere whitespace-pre-wrap">{data?.detail ?? i.detail}</p>}
        {i.picture && <Shot chat={chat} item={i.id} at={0} name="What it looked at" />}
        {data?.output && <pre className={`max-h-80 ${BLOCK}`}>{data.output}</pre>}
        {i.more && !data && !error && <p className="text-soft">Loading</p>}
        <Problem>{error}</Problem>
      </div>
    </Fold>
  );
}

const shots = new Map<string, Promise<string>>();
function Shot({ chat, item, at, name }: { chat: string; item: string; at: number; name: string }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [asked, setAsked] = useState(false);
  const show = () => {
    const key = `${item} ${at}`;
    setAsked(true);
    setError("");
    if (!shots.has(key)) {
      shots.set(key, look<string>({ t: "picture", id: chat, item, at }));
      if (shots.size > 20) shots.delete(shots.keys().next().value!);
    }
    shots.get(key)!.then((u) => (/^data:image\//.test(u) ? setUrl(u) : setError("That isn't a picture.")), (e) => (shots.delete(key), setAsked(false), setError(said(e))));
  };
  if (url) return <img src={url} alt={name} className="max-h-[70dvh] max-w-full rounded-lg ring-1 ring-line" />;
  return <div><button type="button" disabled={asked && !error} onClick={show} className="min-h-11 max-w-full truncate rounded-lg px-3 text-sm font-medium ring-1 ring-line ring-inset active:bg-ink/8 disabled:text-soft">{asked && !error ? "Loading the picture" : `Show ${name === "What it looked at" ? "what it looked at" : name}`}</button><Problem>{error}</Problem></div>;
}

function Attached({ names, shots, chat, item, spaced }: { names: string[]; shots: number[]; chat: string; item: string; spaced: boolean }) {
  const others = names.filter((_, n) => !shots.includes(n));
  return (
    <div className={`space-y-2 ${spaced ? "mt-2" : ""}`}>
      {shots.map((at) => <Shot key={at} chat={chat} item={item} at={at} name={names[at]} />)}
      {others.length > 0 && <p className="text-sm text-soft wrap-anywhere">With {others.join(", ")}</p>}
    </div>
  );
}

const ENDED: Record<string, string> = { failed: "failed after ", stopped: "stopped after " };

/** An agent the agent started. It has a page of its own, with all it did. */
function Subagent({ item: i, chat }: { item: Slim; chat: string }) {
  const paged = usePhone((s) => !!s.chat?.about?.helpers);
  const { busy, error, answer } = useAnswer();
  if (!paged) return <SubagentHere item={i} chat={chat} />;
  const running = i.state === "running";
  const last = (i.steps as Slim[]).at(-1);
  const now = !last ? "Starting" : last.kind === "tool" ? `${last.label} ${last.detail}` : last.kind === "text" ? last.text.replace(/[*`#]/g, "") : "Thinking";
  return (
    <div className="text-sm">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => go({ at: "helper", id: chat, item: i.id })} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <span className="block text-soft">Subagent{i.type && i.type !== "general-purpose" && `, ${i.type}`}{running ? ", working" : i.seconds !== undefined && <span className={i.state === "failed" ? "text-cut" : ""}>, {ENDED[i.state] ?? "took "}{took(i.seconds)}</span>}</span>
            <span className="line-clamp-2 font-medium wrap-anywhere">{i.task || "Working on part of this"}</span>
            {running && <span className="block truncate text-soft">{now}</span>}
          </span>
          <CaretRight size={12} weight="bold" className="shrink-0 text-soft" />
        </button>
        {running && i.stoppable && <button type="button" disabled={busy} aria-label={`Stop subagent: ${i.task}`} onClick={() => answer({ t: "stopHelper", id: chat, item: i.id })} className={SMALL}>Stop</button>}
      </div>
      <Problem>{error}</Problem>
    </div>
  );
}

/** For a PC that can't send one by itself. The latest steps show while it works, and more once it's opened. */
function SubagentHere({ item: i, chat }: { item: Slim; chat: string }) {
  const { busy, error, answer } = useAnswer();
  const [open, setOpen] = useState(false);
  const running = i.state === "running";
  const all = i.steps as Slim[];
  const steps = open ? all : running ? all.slice(-3) : [];
  const kind = i.type && i.type !== "general-purpose" ? `, ${i.type}` : "";
  return (
    <div className="text-sm">
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 min-w-0 flex-1 text-left">
          <span className="block text-soft">Subagent{kind}{running ? ", working" : i.seconds !== undefined && <span className={i.state === "failed" ? "text-cut" : ""}>, {ENDED[i.state] ?? "took "}{took(i.seconds)}</span>}</span>
          <span className={`block font-medium wrap-anywhere ${open ? "" : "line-clamp-2"}`}>{i.task || "Working on part of this"}</span>
        </button>
        {running && i.stoppable && <button type="button" disabled={busy} aria-label={`Stop subagent: ${i.task}`} onClick={() => answer({ t: "stopHelper", id: chat, item: i.id })} className="h-11 shrink-0 rounded-lg px-4 font-medium ring-1 ring-line ring-inset active:bg-ink/8 disabled:opacity-40">Stop</button>}
      </div>
      <Problem>{error}</Problem>
      {(running || open) && (
        <div className="mt-1.5 space-y-2 border-l border-line pl-3">
          {open && i.before > 0 && <p className="text-soft">Earlier steps are on the PC</p>}
          {steps.map((s) => (!open && s.kind === "text" ? <p key={s.id} className="line-clamp-2 text-soft wrap-anywhere">{s.text}</p> : <Shown key={s.id} item={s} chat={chat} />))}
          {running && !all.length && <p className="text-soft">Starting</p>}
          {open && i.reply && <Words text={i.reply} />}
          {open && !running && !all.length && !i.reply && <p className="text-soft">It did nothing that can be shown.</p>}
        </div>
      )}
    </div>
  );
}

function Ask({ item: i, chat }: { item: Slim; chat: string }) {
  const { busy, error, answer } = useAnswer();
  const team = i.tool === "TeamPlan";
  const plan = i.tool === "ExitPlanMode";
  if (i.state !== "open")
    return <p className="flex gap-2 text-sm text-soft"><span className="shrink-0 font-medium">{{ allowed: "You allowed", denied: "You declined", expired: "No answer given to" }[i.state as "allowed"]}</span><span className="min-w-0 truncate font-mono text-[13px] leading-5">{plan || team ? "the plan" : i.detail || i.label}</span></p>;
  const say = (allow: boolean) => answer({ t: "answer", id: chat, item: i.id, allow });
  return (
    <section className="rounded-xl bg-raised p-4 shadow-lift ring-1 ring-line">
      <h2 className="font-semibold">{team ? "Go ahead with this plan?" : plan ? "Ready to go ahead with this plan?" : i.label === "Run" ? "Run this command?" : i.label === "Edit" || i.label === "Write" ? "Change this file?" : `Allow ${i.label}?`}</h2>
      {i.helper && <p className="mt-1 text-sm text-soft">Asked by the subagent working on "{i.helper}"</p>}
      {team ? <p className="mt-1 text-sm text-soft">If you'd like it changed, stop here and say what's different.</p> : plan ? <div className="mt-3"><Words text={i.detail} /></div> : <pre className={`mt-3 max-h-72 ${BLOCK}`}>{i.detail}</pre>}
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy} onClick={() => say(false)} className={PLAIN}>{team ? "Stop here" : plan ? "Keep planning" : "Decline"}</button>
        <button type="button" disabled={busy} onClick={() => say(true)} className={SOLID}>{plan || team ? "Go ahead" : "Allow"}</button>
      </div>
      {error && <div className="mt-3"><Problem>{error}</Problem></div>}
    </section>
  );
}

function Questions({ item: i, chat }: { item: Slim; chat: string }) {
  const can = useCan();
  const { busy, error, answer } = useAnswer();
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  const questions = i.questions as Question[];
  if (i.state !== "open") return <div className="space-y-1 text-sm text-soft">{questions.map((q) => <p key={q.question}>{q.question} <span className="font-medium text-ink">{i.answers?.[q.question] ?? "No answer given"}</span></p>)}</div>;
  const answerTo = (q: Question) => [...(picked[q.question] ?? []), ...(own[q.question]?.trim() ? [own[q.question].trim()] : [])].join(", ");
  const done = questions.filter(answerTo).length;
  const reply = (skip: boolean) => answer({ t: "reply", id: chat, item: i.id, answers: Object.fromEntries(questions.map((q) => [q.question, skip ? "" : answerTo(q)])) });
  return (
    <section className="space-y-5 rounded-xl bg-raised p-4 shadow-lift ring-1 ring-line">
      {questions.map((q) => (
        <fieldset key={q.question}>
          <legend className="mb-2 font-semibold">{q.question}</legend>
          {q.options.map((o) => {
            const on = !!picked[q.question]?.includes(o.label);
            const now = picked[q.question] ?? [];
            return (
              <button key={o.label} type="button" aria-pressed={on} onClick={() => (setPicked({ ...picked, [q.question]: !q.multiSelect ? [o.label] : on ? now.filter((x) => x !== o.label) : [...now, o.label] }), !q.multiSelect && setOwn({ ...own, [q.question]: "" }))} className="mt-1.5 block min-h-12 w-full rounded-lg px-4 py-2.5 text-left ring-1 ring-line ring-inset aria-pressed:bg-ink aria-pressed:text-ground">
                <span className="font-medium">{o.label}</span>
                {o.description && <span className="block text-sm opacity-75">{o.description}</span>}
              </button>
            );
          })}
          {can && <input value={own[q.question] ?? ""} aria-label={`Something else: ${q.question}`} placeholder="Something else" onChange={(e) => (setOwn({ ...own, [q.question]: e.target.value }), !q.multiSelect && setPicked({ ...picked, [q.question]: [] }))} className="mt-1.5 h-12 w-full rounded-lg bg-ground px-4 ring-1 ring-line ring-inset focus:ring-ink/50" />}
        </fieldset>
      ))}
      <div className="flex gap-2">
        {can && <button type="button" disabled={busy} onClick={() => reply(true)} className={PLAIN}>Skip</button>}
        <button type="button" disabled={busy || (can ? !done : done < questions.length)} onClick={() => reply(false)} className={SOLID}>Answer</button>
      </div>
      <Problem>{error}</Problem>
    </section>
  );
}
