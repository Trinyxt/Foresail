import { ArrowLeft, ArrowUp, CaretRight, Plus, PushPin, Stop } from "@phosphor-icons/react";
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Question } from "../lib/types";
import type { ModelRow, Slim } from "../lib/wire";
import { ask, openChat, usePhone, type ChatRow } from "./link";

type Place = { at: "list" } | { at: "new" } | { at: "chat"; id: string };

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ago = (time: number) => {
  const m = Math.floor((Date.now() - time) / 60_000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
};
const took = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

export function App() {
  const link = usePhone((s) => s.link);
  const list = usePhone((s) => s.list);
  const [place, setPlace] = useState<Place>({ at: "list" });
  // The phone's own back button and gesture work too.
  useEffect(() => {
    history.replaceState({ at: "list" }, "");
    const back = (e: PopStateEvent) => {
      const to: Place = e.state ?? { at: "list" };
      openChat(to.at === "chat" ? to.id : null);
      setPlace(to);
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const go = (to: Place, instead = false) => {
    history[instead ? "replaceState" : "pushState"](to, "");
    openChat(to.at === "chat" ? to.id : null);
    setPlace(to);
  };

  if (link === "none" || link === "removed")
    return (
      <Notice title={link === "none" ? "Add this phone from your PC" : "This phone isn't connected any more"}>
        {link === "removed" && <p className="mb-3">It was removed on the PC, or its code had run out or been used.</p>}
        <ol className="list-decimal space-y-2 pl-5">
          <li>Open Foresail on your PC</li>
          <li>Go to Settings, then Remote</li>
          <li>Choose Add a phone, and scan the code with this phone's camera</li>
        </ol>
      </Notice>
    );
  if (!list) return <Notice title={link === "away" ? "Your PC isn't reachable" : "Connecting to your PC"}>{link === "away" ? "Check that it's on and Foresail is open. This page connects by itself when it is." : "This takes a moment."}</Notice>;
  return (
    <div className="flex h-full flex-col">
      {link !== "ready" && (
        <p role="status" className="bg-ink px-5 pt-[max(8px,env(safe-area-inset-top))] pb-2 text-sm font-medium text-ground">
          {link === "away" ? "Your PC isn't reachable. Is Foresail open on it?" : "Reconnecting"}
        </p>
      )}
      {place.at === "list" && <Chats go={go} />}
      {place.at === "new" && <NewChat go={go} />}
      {place.at === "chat" && <Chat key={place.id} id={place.id} />}
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex h-full flex-col justify-end px-6 pb-[max(48px,env(safe-area-inset-bottom))]">
      <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance">{title}</h1>
      <div className="mt-4 leading-relaxed text-soft">{children}</div>
    </main>
  );
}

function Top({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-1 border-b border-line px-2 pt-[max(6px,env(safe-area-inset-top))] pb-1.5">
      <button type="button" aria-label="Back to chats" onClick={() => history.back()} className="grid size-11 shrink-0 place-items-center rounded-lg active:bg-ink/8"><ArrowLeft size={20} weight="bold" /></button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-semibold">{title}</h1>
        {hint && <p className="truncate text-[13px] leading-tight text-soft">{hint}</p>}
      </div>
      {children}
    </header>
  );
}

const useColor = (agentId: string) => usePhone((s) => s.list?.agents.find((a) => a.id === agentId)?.color ?? "var(--soft)");

/* ---- Every chat ---- */

function Chats({ go }: { go: (to: Place) => void }) {
  const chats = usePhone((s) => s.list!.chats);
  const asking = chats.filter((c) => c.status === "waiting");
  const rest = chats.filter((c) => c.status !== "waiting");
  const rows = (some: ChatRow[]) => <ul>{some.map((c) => <Row key={c.id} chat={c} open={() => go({ at: "chat", id: c.id })} />)}</ul>;
  return (
    <>
      <main className="min-h-0 flex-1 overflow-y-auto px-3 pt-[max(20px,env(safe-area-inset-top))] pb-28">
        <h1 className="px-2 pb-3 text-3xl font-semibold tracking-tight">Chats</h1>
        {asking.length > 0 && <section aria-label="Waiting for you" className="mb-3 border-b border-line pb-3"><h2 className="px-2 pb-1 text-sm font-semibold text-soft">Waiting for you</h2>{rows(asking)}</section>}
        {rows(rest)}
        {!chats.length && <p className="px-2 text-soft">No chats yet. Start one and it runs on your PC.</p>}
      </main>
      <button type="button" onClick={() => go({ at: "new" })} className="fixed right-5 bottom-[max(20px,env(safe-area-inset-bottom))] flex h-13 items-center gap-2 rounded-xl bg-ink pr-5 pl-4 font-semibold text-ground shadow-lift active:opacity-80"><Plus size={18} weight="bold" /> New chat</button>
    </>
  );
}

function Row({ chat, open }: { chat: ChatRow; open: () => void }) {
  const color = useColor(chat.agentId);
  const working = chat.status === "working";
  const state = { working: "Working", waiting: "Needs an answer", failed: "Stopped with a problem", idle: chat.unread ? "Finished" : "" }[chat.status];
  return (
    <li>
      <button type="button" onClick={open} className="flex min-h-16 w-full items-center gap-3 rounded-lg px-2 py-2 text-left active:bg-ink/8">
        <span aria-hidden className={`h-9 w-[3px] shrink-0 rounded-full ${working ? "animate-pulse" : ""}`} style={{ background: color }} />
        <span className="min-w-0 flex-1">
          <span className={`line-clamp-1 leading-snug ${chat.unread || chat.status === "waiting" ? "font-semibold" : ""}`}>{chat.title}</span>
          <span className="line-clamp-1 text-sm text-soft">{state && <span className={chat.status === "failed" ? "text-cut" : "font-medium text-ink"}>{state}</span>}{state && chat.project && ", "}{chat.project || (!state && "No folder")}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-sm text-soft tabular-nums">{chat.pinned && <PushPin size={13} weight="fill" aria-label="Pinned" />}{ago(chat.updatedAt)}</span>
      </button>
    </li>
  );
}

/* ---- A new one ---- */

const MODES = { ask: "It asks before commands and edits.", edits: "It edits files freely and asks about commands.", auto: "It decides what's risky enough to ask about.", full: "It has full access and never asks." };

function NewChat({ go }: { go: (to: Place, instead?: boolean) => void }) {
  const { agents, projects, usual } = usePhone((s) => s.list!);
  const ready = agents.filter((a) => a.ready);
  const [agentId, setAgent] = useState(ready.some((a) => a.id === usual.agentId) ? usual.agentId : (ready[0]?.id ?? ""));
  const [projectId, setProject] = useState(projects.some((p) => p.id === usual.projectId) ? usual.projectId : "");
  const offer = usePhone((s) => s.models[agentId]);
  // Kept for each agent, so looking at another one doesn't lose it.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const model = offer && (offer.models.some((m) => m.id === picked[agentId]) ? picked[agentId] : offer.usual);
  const [error, setError] = useState("");
  const start = async (text: string) => {
    setError("");
    try {
      const id = await ask({ t: "new", text, agentId, projectId, model });
      if (id) go({ at: "chat", id }, true);
    } catch (e) {
      setError(said(e));
      throw e;
    }
  };
  return (
    <>
      <Top title="New chat" />
      <main className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {ready.length ? (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Agent</legend>
            <div className="flex flex-wrap gap-2">
              {ready.map((a) => (
                <button key={a.id} type="button" aria-pressed={a.id === agentId} onClick={() => setAgent(a.id)} className="flex h-11 items-center gap-2 rounded-lg px-4 font-medium ring-1 ring-line ring-inset aria-pressed:bg-ink aria-pressed:text-ground">
                  <span aria-hidden className="h-3.5 w-[3px] rounded-full" style={{ background: a.color }} />{a.name}
                </button>
              ))}
            </div>
          </fieldset>
        ) : <p className="text-cut">No agent is ready on your PC. Open Agents in Foresail there.</p>}
        {offer && model !== undefined && (
          <Pick label="Model" value={model} onPick={(m) => setPicked({ ...picked, [agentId]: m })}>
            {sorted(offer.models).map(([group, some]) => {
              const options = some.map((m) => <option key={m.id} value={m.id}>{m.name}</option>);
              return group ? <optgroup key={group} label={group}>{options}</optgroup> : options;
            })}
          </Pick>
        )}
        <Pick label="Project" value={projectId} onPick={setProject}>
          <option value="">No folder</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Pick>
        <p className="text-sm text-soft">{MODES[usual.mode]} Change that in Foresail on your PC.</p>
        {error && <p role="alert" className="text-cut">{error}</p>}
      </main>
      <Box placeholder="What should it do?" send={start} blocked={!agentId} focus />
    </>
  );
}

/** Under who makes them, with older ones last. */
function sorted(models: ModelRow[]) {
  const groups = new Map<string, ModelRow[]>();
  for (const m of [...models.filter((m) => !m.older), ...models.filter((m) => m.older)]) {
    const group = m.older ? "More models" : (m.group ?? "");
    groups.set(group, [...(groups.get(group) ?? []), m]);
  }
  return [...groups];
}

/** The phone's own list, which has the most room and works with a thumb. */
function Pick({ label, value, onPick, children }: { label: string; value: string; onPick: (value: string) => void; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-semibold">{label}</span>
      <span className="relative block">
        <select value={value} onChange={(e) => onPick(e.target.value)} className="h-12 w-full appearance-none truncate rounded-lg bg-raised pr-10 pl-4 ring-1 ring-line ring-inset">{children}</select>
        <CaretRight size={14} weight="bold" className="pointer-events-none absolute top-4 right-4 rotate-90" />
      </span>
    </label>
  );
}

/** Where messages are typed. What was typed stays when sending fails. */
function Box({ placeholder, send, blocked, focus, stop }: { placeholder: string; send: (text: string) => Promise<unknown>; blocked?: boolean; focus?: boolean; stop?: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);
  const submit = async () => {
    if (busy || blocked || !text.trim()) return;
    setBusy(true);
    await send(text.trim()).then(() => setText(""), () => {});
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => (e.preventDefault(), submit())} className="shrink-0 px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
      <div className="flex items-end gap-1 rounded-2xl bg-raised p-1.5 pl-4 shadow-lift ring-1 ring-line focus-within:ring-ink/40">
        <textarea ref={input} autoFocus={focus} aria-label={placeholder} placeholder={placeholder} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} className="min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 leading-normal select-text disabled:opacity-60" />
        {stop && <button type="button" aria-label="Stop the agent" onClick={stop} className="grid size-11 shrink-0 place-items-center rounded-xl ring-1 ring-line ring-inset active:bg-ink/8"><Stop size={16} weight="fill" /></button>}
        {(!stop || text.trim()) && <button type="submit" aria-label="Send" disabled={busy || blocked || !text.trim()} className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink text-ground transition-opacity disabled:opacity-30"><ArrowUp size={18} weight="bold" /></button>}
      </div>
    </form>
  );
}

/* ---- One chat ---- */

const STEP = 60;

function Chat({ id }: { id: string }) {
  const row = usePhone((s) => s.list!.chats.find((c) => c.id === id));
  const chat = usePhone((s) => (s.chat?.id === id ? s.chat : null));
  const gone = usePhone((s) => s.gone === id);
  const color = useColor(row?.agentId ?? "");
  const [error, setError] = useState("");
  const scroller = useRef<HTMLElement>(null);
  const atEnd = useRef(true);
  const fromEnd = useRef<number | null>(null);
  const busy = row?.status === "working" || row?.status === "waiting";
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Earlier messages go in above without moving what's being read.
    if (fromEnd.current !== null) (el.scrollTop = el.scrollHeight - fromEnd.current), (fromEnd.current = null);
    else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [chat, error]);
  const attempt = async (what: Promise<unknown>) => {
    setError("");
    try {
      await what;
    } catch (e) {
      setError(said(e));
      throw e;
    }
  };
  if (gone) return <><Top title="Chat" /><main className="p-5 text-soft">This chat has been deleted.</main></>;
  return (
    <>
      <Top title={row?.title ?? "Chat"} hint={row?.project} />
      <main ref={scroller} onScroll={({ currentTarget: el }) => (atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
        {!chat ? <p className="text-soft">Loading</p> : (
          <>
            {chat.earlier && <button type="button" onClick={() => ((fromEnd.current = scroller.current!.scrollHeight - scroller.current!.scrollTop), openChat(id, chat.items.length + STEP))} className="mb-4 h-11 w-full rounded-lg text-sm font-medium ring-1 ring-line ring-inset active:bg-ink/8">Show earlier messages</button>}
            <div className="space-y-4 border-l-[3px] pl-4" style={{ borderColor: color }}>
              {chat.items.map((i) => <Shown key={i.id} item={i} chat={id} />)}
              {row?.status === "working" && <p role="status" className="animate-pulse text-sm font-medium text-soft">Working</p>}
              {chat.queued.map((q, i) => <div key={i} className="rounded-xl px-4 py-3 text-soft ring-1 ring-line"><p className="mb-1 text-[13px] font-medium">Sends when it's done</p><p className="whitespace-pre-wrap wrap-anywhere">{q}</p></div>)}
            </div>
            {error && <p role="alert" className="mt-4 text-cut">{error}</p>}
          </>
        )}
      </main>
      <Box placeholder="Message" blocked={!chat} send={(text) => ((atEnd.current = true), attempt(ask({ t: "send", id, text })))} stop={busy ? () => void attempt(ask({ t: "stop", id })).catch(() => {}) : undefined} />
    </>
  );
}

const DOING: Record<string, [string, string]> = { plan: ["Planning", "Planned"], code: ["Coding", "Coded"], check: ["Checking", "Checked"], fix: ["Fixing", "Fixed"] };
const VERDICT: Record<string, string> = { pass: "No problems found", problems: "Found problems", unclear: "Couldn't tell if it's right" };
const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

const Shown = memo(function Shown({ item: i, chat }: { item: Slim; chat: string }) {
  switch (i.kind) {
    case "user":
      return (
        <div className="rounded-xl bg-raised px-4 py-3 ring-1 ring-line select-text">
          <p className="whitespace-pre-wrap wrap-anywhere">{i.text}</p>
          {i.files && <p className={`text-sm text-soft wrap-anywhere ${i.text ? "mt-2" : ""}`}>With {i.files.join(", ")}</p>}
        </div>
      );
    case "text": return <Words text={i.text} />;
    case "tool":
      return <p className="flex gap-2 text-sm text-soft"><span className={`shrink-0 font-medium ${i.state === "failed" ? "text-cut" : ""}`}>{i.label}{i.state === "failed" && ", failed"}</span><span className="min-w-0 truncate font-mono text-[13px] leading-5">{i.detail}</span></p>;
    case "helper": return <Subagent item={i} chat={chat} />;
    case "shell":
      return <div className="text-sm"><p className="font-mono text-[13px] wrap-anywhere">{i.command}</p>{i.output && <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-sunk px-3 py-2 font-mono text-[13px] select-text">{i.output}</pre>}</div>;
    case "ask": return <Ask item={i} chat={chat} />;
    case "question": return <Questions item={i} chat={chat} />;
    case "error": return <p role="alert" className="rounded-xl px-4 py-3 text-sm whitespace-pre-wrap text-cut ring-1 ring-cut/50 wrap-anywhere">{i.text}</p>;
    case "step": {
      const [doing, did] = DOING[i.fixing ? "fix" : i.role];
      return <p className="pt-3 text-sm text-soft"><span className="font-semibold text-ink">{i.answered ? "Answered" : i.state === "done" ? did : doing}</span> with {i.model}{i.state === "stopped" && ", not finished"}{i.verdict && <span className="block font-medium text-ink">{VERDICT[i.verdict]}</span>}</p>;
    }
    case "undo": return <p className="text-sm text-soft">{i.redo ? "Changes made again" : "Changes undone"} in {files(i.files)}</p>;
    case "kept": return <p className="text-sm text-soft">Brought into {i.project}: {files(i.files)}</p>;
    case "end": return <p className="pb-2 text-[13px] text-soft">{i.stopped ? "You stopped this after" : "Took"} {took(i.seconds)}</p>;
    default: return null;
  }
});

const ENDED: Record<string, string> = { failed: "Failed after ", stopped: "Stopped after " };

/** An agent the agent started. The latest steps show while it works, and more once it's opened. */
function Subagent({ item: i, chat }: { item: Slim; chat: string }) {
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
          <span className="block text-soft">Subagent{kind}{i.state === "running" ? ", working" : i.seconds !== undefined && <span className={i.state === "failed" ? "text-cut" : ""}>, {(ENDED[i.state] ?? "took ").toLowerCase()}{took(i.seconds)}</span>}</span>
          <span className={`block font-medium wrap-anywhere ${open ? "" : "line-clamp-2"}`}>{i.task || "Working on part of this"}</span>
        </button>
        {running && i.stoppable && <button type="button" disabled={busy} aria-label={`Stop subagent: ${i.task}`} onClick={() => answer({ t: "stopHelper", id: chat, item: i.id })} className="h-11 shrink-0 rounded-lg px-4 font-medium ring-1 ring-line ring-inset active:bg-ink/8 disabled:opacity-40">Stop</button>}
      </div>
      {error && <p role="alert" className="mt-1 text-cut">{error}</p>}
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

const PLUGINS = [remarkGfm];
const PARTS: Components = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
  // A picture from elsewhere would tell its server that you're reading this.
  img: ({ alt }) => <span className="text-soft">{alt || "Picture"}</span>,
};
const Words = memo(function Words({ text }: { text: string }) {
  return <div className="prose-agent"><Markdown remarkPlugins={PLUGINS} components={PARTS}>{text}</Markdown></div>;
});

const BUTTON = "h-12 flex-1 rounded-xl px-4 font-semibold transition-opacity disabled:opacity-40";
const SOLID = `${BUTTON} bg-ink text-ground active:opacity-80`;
const PLAIN = `${BUTTON} ring-1 ring-line ring-inset active:bg-ink/8`;

function useAnswer() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answer = (what: Parameters<typeof ask>[0]) => {
    setBusy(true);
    setError("");
    ask(what).catch((e) => (setError(said(e)), setBusy(false)));
  };
  return { busy, error, answer };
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
      {team ? <p className="mt-1 text-sm text-soft">If you'd like it changed, stop here and say what's different.</p> : plan ? <div className="mt-3"><Words text={i.detail} /></div> : <pre className="mt-3 max-h-72 overflow-auto rounded-lg bg-sunk px-3 py-2.5 font-mono text-[13px] whitespace-pre-wrap select-text wrap-anywhere">{i.detail}</pre>}
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy} onClick={() => say(false)} className={PLAIN}>{team ? "Stop here" : plan ? "Keep planning" : "Decline"}</button>
        <button type="button" disabled={busy} onClick={() => say(true)} className={SOLID}>{plan || team ? "Go ahead" : "Allow"}</button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-cut">{error}</p>}
    </section>
  );
}

function Questions({ item: i, chat }: { item: Slim; chat: string }) {
  const { busy, error, answer } = useAnswer();
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const questions = i.questions as Question[];
  if (i.state !== "open") return <div className="space-y-1 text-sm text-soft">{questions.map((q) => <p key={q.question}>{q.question} <span className="font-medium text-ink">{i.answers?.[q.question] ?? "No answer given"}</span></p>)}</div>;
  return (
    <section className="space-y-5 rounded-xl bg-raised p-4 shadow-lift ring-1 ring-line">
      {questions.map((q) => (
        <fieldset key={q.question}>
          <legend className="mb-2 font-semibold">{q.question}</legend>
          {q.options.map((o) => {
            const on = !!picked[q.question]?.includes(o.label);
            const now = picked[q.question] ?? [];
            return (
              <button key={o.label} type="button" aria-pressed={on} onClick={() => setPicked({ ...picked, [q.question]: !q.multiSelect ? [o.label] : on ? now.filter((x) => x !== o.label) : [...now, o.label] })} className="mt-1.5 block min-h-12 w-full rounded-lg px-4 py-2.5 text-left ring-1 ring-line ring-inset aria-pressed:bg-ink aria-pressed:text-ground">
                <span className="font-medium">{o.label}</span>
                {o.description && <span className="block text-sm opacity-75">{o.description}</span>}
              </button>
            );
          })}
        </fieldset>
      ))}
      <button type="button" disabled={busy || !questions.every((q) => picked[q.question]?.length)} onClick={() => answer({ t: "reply", id: chat, item: i.id, answers: Object.fromEntries(questions.map((q) => [q.question, picked[q.question].join(", ")])) })} className={`${SOLID} w-full`}>Answer</button>
      {error && <p role="alert" className="text-sm text-cut">{error}</p>}
    </section>
  );
}
