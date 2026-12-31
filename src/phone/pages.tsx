/** Pages next to the chats: what changed, the side chat, searching, the archive and usage. */
import { ArrowsClockwise, CaretRight } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { linesOf } from "../lib/plain";
import type { ChangedFile, Changes as Changed, ChatRow, Found, Slim } from "../lib/wire";
import { Row } from "./App";
import { Box } from "./Box";
import { ask, look, usePhone } from "./link";
import { Bar, files, go, IconButton, Problem, said, SMALL, SOLID, Top, useAnswer, useColor, when, Words } from "./parts";

const MAIN = "min-h-0 flex-1 overflow-y-auto overscroll-contain";

/* ---- Changes ---- */

export function Changes({ id }: { id: string }) {
  const status = usePhone((s) => s.chat?.about?.status);
  const steps = usePhone((s) => s.chat?.items.length);
  const [data, setData] = useState<Changed>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [again, setAgain] = useState(0);
  const { busy, error: refused, answer } = useAnswer();
  useEffect(() => {
    let here = true;
    // Agents change files as they go, so it's looked at again after every step.
    const timer = setTimeout(() => look<Changed>({ t: "changes", id }).then((d) => here && (setData(d), setError("")), (e) => here && setError(said(e))), data ? 600 : 0);
    return () => ((here = false), clearTimeout(timer));
  }, [id, status, steps, again]);
  const [plus, minus] = [data?.files.reduce((n, f) => n + f.plus, 0) ?? 0, data?.files.reduce((n, f) => n + f.minus, 0) ?? 0];
  const several = new Set(data?.files.map((f) => f.folder)).size > 1;
  return (
    <>
      <Top title="Changes" hint={data?.files.length ? `${files(data.files.length)}, ${plus} added, ${minus} removed` : undefined}>
        <IconButton label="Check again" onClick={() => setAgain(again + 1)}><ArrowsClockwise size={19} /></IconButton>
      </Top>
      <main className={`${MAIN} pb-6`}>
        <div className="space-y-2 px-5 pt-4 empty:hidden">
          <Problem>{error}</Problem>
          {!data && !error && <p className="text-soft">Loading</p>}
          {data?.problems.map((p) => <p key={p} className="text-sm text-soft wrap-anywhere">{p}</p>)}
          {data && !data.files.length && !data.problems.length && <p className="text-soft">No uncommitted changes. Files the agent edits show up here.</p>}
        </div>
        {data?.files.map((f, n) => (
          <div key={`${f.folder} ${f.path}`}>
            {several && f.folder !== data.files[n - 1]?.folder && <h2 className="px-5 pt-4 pb-1 text-sm font-semibold">{f.folder}</h2>}
            <ChangeOf file={f} startOpen={data.files.length < 4} />
          </div>
        ))}
        {note && <p role="status" className="px-5 pt-4 text-sm text-soft">{note}</p>}
      </main>
      {!!data?.files.length && (
        <form onSubmit={(e) => (e.preventDefault(), setNote(""), answer({ t: "commit", id, message }, () => (setMessage(""), setNote("Committed."), setAgain(again + 1))))} className="shrink-0 border-t border-line px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <Problem>{refused}</Problem>
          <div className="flex gap-2">
            <input value={message} aria-label="Commit message" placeholder="Describe these changes" onChange={(e) => setMessage(e.target.value)} className="h-12 min-w-0 flex-1 rounded-xl bg-raised px-4 ring-1 ring-line ring-inset focus:ring-ink/50" />
            <button type="submit" disabled={busy || !message.trim() || status === "working"} className={`${SOLID} flex-none`}>Commit all</button>
          </div>
        </form>
      )}
    </>
  );
}

function ChangeOf({ file: f, startOpen }: { file: ChangedFile; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const lines = useMemo(() => (open ? linesOf(f.patch) : []), [open, f.patch]);
  const [folder, name] = [f.path.slice(0, f.path.lastIndexOf("/") + 1), f.path.slice(f.path.lastIndexOf("/") + 1)];
  return (
    <section aria-label={f.path} className="border-b border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center gap-3 px-5 py-2 text-left active:bg-ink/8">
        <CaretRight size={12} weight="bold" className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{name}</span>{folder && <span className="block truncate text-[13px] text-soft">{folder}</span>}</span>
        <span className="flex shrink-0 gap-2 text-sm font-medium tabular-nums">{f.plus > 0 && <span className="text-add">+{f.plus}</span>}{f.minus > 0 && <span className="text-cut">−{f.minus}</span>}</span>
      </button>
      {open && (
        <div className="overflow-x-auto bg-sunk py-2 font-mono text-[12.5px] leading-5 select-text">
          <div className="w-max min-w-full">
            {lines.map((l, i) => (l ? (
              <div key={i} className={`flex whitespace-pre ${l.sign === "+" ? "bg-add/12" : l.sign === "-" ? "bg-cut/12" : ""}`}><span aria-hidden className="w-11 shrink-0 pr-2 text-right text-soft/80 select-none">{l.number}</span><span className={`w-4 shrink-0 ${l.sign === "+" ? "text-add" : "text-cut"}`}>{l.sign}</span><span className="pr-5">{l.text}</span></div>
            ) : i > 0 && <div key={i} className="my-1.5 border-t border-line" />))}
          </div>
          {!lines.length && <p className="px-5 font-sans text-sm text-soft">Nothing to show for this kind of file.</p>}
          {f.cut && <p className="px-5 pt-2 font-sans text-sm text-soft">The rest is too long to send. It's all on the PC.</p>}
        </div>
      )}
    </section>
  );
}

/* ---- The side chat ---- */

export function Side({ id }: { id: string }) {
  const items = usePhone((s) => (s.chat?.id === id ? s.chat.items : null));
  const asides = items?.filter((i) => i.kind === "aside") ?? [];
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const last = asides.at(-1);
  useEffect(() => void end.current?.scrollIntoView({ block: "end" }), [asides.length, last?.state]);
  return (
    <>
      <Top title="On the side" hint="It knows the chat, but this stays out of it" />
      <main className={`${MAIN} space-y-6 px-5 py-5`}>
        {items && !asides.length && <p className="text-soft">Ask about the chat without getting in the way of what the agent is doing.</p>}
        {asides.map((a) => <Aside key={a.id} item={a} chat={id} />)}
        <Problem>{error}</Problem>
        <div ref={end} />
      </main>
      <Box placeholder="Ask on the side" attach={false} blocked={!items} send={async (text) => {
        setError("");
        await ask({ t: "aside", id, text }).catch((e) => { setError(said(e)); throw e; });
      }} />
      <div className="h-[max(12px,env(safe-area-inset-bottom))] shrink-0" />
    </>
  );
}

function Aside({ item: a, chat }: { item: Slim; chat: string }) {
  const { busy, error, answer } = useAnswer();
  return (
    <section>
      <div className="ml-6 rounded-xl bg-raised px-4 py-3 ring-1 ring-line"><Words text={a.question} typed /></div>
      <div className="mt-3">{a.state === "running" ? <p role="status" className="animate-pulse text-sm font-medium text-soft">Thinking</p> : <Words text={a.answer} />}</div>
      {a.state === "done" && <div className="mt-3">{a.sent ? <p className="text-sm text-soft">Sent to the main chat</p> : <button type="button" disabled={busy} onClick={() => answer({ t: "pass", id: chat, item: a.id })} className={SMALL}>Send to main chat</button>}</div>}
      <Problem>{error}</Problem>
    </section>
  );
}

/* ---- Finding chats ---- */

/** Kept while a chat it found is being read. */
let lastFind = "";
export function Find() {
  const [text, setText] = useState(lastFind);
  const [found, setFound] = useState<Found>();
  const [error, setError] = useState("");
  useEffect(() => {
    lastFind = text;
    if (!text.trim()) return setFound(undefined);
    let here = true;
    const timer = setTimeout(() => look<Found>({ t: "find", text }).then((f) => here && (setFound(f), setError("")), (e) => here && setError(said(e))), 250);
    return () => ((here = false), clearTimeout(timer));
  }, [text]);
  return (
    <>
      <Top title="Search" />
      <div className="shrink-0 px-4 pt-4 pb-2"><input type="search" autoFocus value={text} aria-label="Search chats" placeholder="Names and messages" onChange={(e) => setText(e.target.value)} className="h-12 w-full rounded-xl bg-raised px-4 ring-1 ring-line ring-inset focus:ring-ink/50" /></div>
      <main className={`${MAIN} px-3 pb-8`}>
        <div className="px-2"><Problem>{error}</Problem></div>
        {found && !found.chats.length && !found.hits.length && <p className="px-2 pt-2 text-soft">Nothing found.</p>}
        {!!found?.chats.length && <section aria-label="Chats"><h2 className="px-2 py-1.5 text-sm font-semibold text-soft">Chats</h2>{found.chats.map((c) => <Row key={c.id} chat={c} />)}</section>}
        {!!found?.hits.length && (
          <section aria-label="Messages" className="mt-3">
            <h2 className="px-2 py-1.5 text-sm font-semibold text-soft">Messages</h2>
            {found.hits.map((h, n) => (
              <button key={n} type="button" onClick={() => go({ at: "chat", id: h.id })} className="block w-full rounded-lg px-2 py-2.5 text-left active:bg-ink/8">
                <span className="line-clamp-1 font-medium">{h.title}</span>
                <span className="line-clamp-2 text-sm text-soft wrap-anywhere">{h.mine && "You: "}{h.text[0]}<mark className="bg-ink/15 text-ink">{h.text[1]}</mark>{h.text[2]}</span>
              </button>
            ))}
          </section>
        )}
      </main>
    </>
  );
}

export function Archived() {
  const [chats, setChats] = useState<ChatRow[]>();
  const [error, setError] = useState("");
  useEffect(() => void look<ChatRow[]>({ t: "archived" }).then(setChats, (e) => setError(said(e))), []);
  return (
    <>
      <Top title="Archived chats" />
      <main className={`${MAIN} px-3 py-3`}>
        <div className="px-2"><Problem>{error}</Problem></div>
        {!chats && !error && <p className="px-2 text-soft">Loading</p>}
        {chats && !chats.length && <p className="px-2 text-soft">Nothing here. Archive a chat to put it away without deleting it.</p>}
        {chats?.map((c) => <Row key={c.id} chat={c} />)}
      </main>
    </>
  );
}

/* ---- Usage ---- */

export function Usage() {
  const usage = usePhone((s) => s.list!.usage ?? []);
  return (
    <>
      <Top title="Usage" />
      <main className={`${MAIN} space-y-7 px-5 py-5`}>
        {!usage.length && <p className="text-soft">No account on your PC says how much of its limits is used.</p>}
        {usage.map((u) => <Limits key={u.agentId} {...u} />)}
      </main>
    </>
  );
}

function Limits({ agentId, limits }: NonNullable<NonNullable<ReturnType<typeof usePhone.getState>["list"]>["usage"]>[number]) {
  const name = usePhone((s) => s.list!.agents.find((a) => a.id === agentId)?.name ?? "");
  const color = useColor(agentId);
  return (
    <section aria-label={name} className="space-y-4">
      <h2 className="font-semibold">{name}</h2>
      {limits.map((l, n) => {
        // Once it has reset, the old number no longer means anything.
        const over = l.resetsAt && l.resetsAt < Date.now();
        const used = over ? 0 : Math.min(100, Math.round(l.used));
        return (
          <div key={n} className="space-y-1.5 text-sm">
            <p className="flex justify-between gap-3"><span className="min-w-0">{l.group && `${l.group}, `}{l.span === "week" ? (l.group ? "week" : "Week") : "5 hours"}{l.resetsAt && !over && <span className="text-soft"> resets {when(l.resetsAt)}</span>}</span><span className={`tabular-nums ${used >= 90 ? "text-cut" : ""}`}>{used}%</span></p>
            <Bar used={used} color={color} />
          </div>
        );
      })}
    </section>
  );
}
