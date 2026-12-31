import { Archive, ArrowSquareOut, ArrowsInSimple, CaretRight, ChatCircleDots, DotsThree, GitDiff, PencilSimple, PushPin, PushPinSlash, Trash, TreeStructure } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { effortName } from "../lib/plain";
import { MODES } from "../lib/types";
import type { About } from "../lib/wire";
import { Box } from "./Box";
import { Shown } from "./Items";
import { ask, openChat, usePhone } from "./link";
import { Efforts, Models, Permission } from "./NewChat";
import { Bar, count, go, IconButton, Pick, PLAIN, Problem, said, Sheet, SMALL, SOLID, Switch, Top, useAnswer, useCan, useColor, when } from "./parts";

const STEP = 60;

export function Chat({ id }: { id: string }) {
  const row = usePhone((s) => s.list!.chats.find((c) => c.id === id));
  const chat = usePhone((s) => (s.chat?.id === id ? s.chat : null));
  const gone = usePhone((s) => s.gone === id);
  const can = useCan();
  const about = chat?.about;
  const color = useColor(about?.agentId ?? row?.agentId ?? "");
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<"menu" | "setup">();
  const scroller = useRef<HTMLElement>(null);
  const atEnd = useRef(true);
  const fromEnd = useRef<number | null>(null);
  const status = about?.status ?? row?.status;
  const busy = status === "working" || status === "waiting";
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
  const does = (what: Parameters<typeof ask>[0]) => void attempt(ask(what)).catch(() => {});
  if (gone) return <><Top title="Chat" /><main className="p-5 text-soft">This chat has been deleted.</main></>;
  const shown = chat?.items.filter((i) => i.kind !== "aside") ?? [];
  return (
    <>
      <Top title={about?.title ?? row?.title ?? "Chat"} hint={[about?.project ?? row?.project, about?.branch].filter(Boolean).join(", ")}>
        {!!about?.helpers?.all && (
          <span className="relative">
            <IconButton label={`Subagents, ${about.helpers.working ? `${about.helpers.working} working` : about.helpers.all}`} onClick={() => go({ at: "helpers", id })}><TreeStructure size={22} /></IconButton>
            {about.helpers.working > 0 && <span aria-hidden className="pointer-events-none absolute top-1 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-ink px-1 text-[11px] leading-none font-semibold text-ground tabular-nums">{about.helpers.working}</span>}
          </span>
        )}
        {can && <IconButton label="Changes" onClick={() => go({ at: "changes", id })}><GitDiff size={21} /></IconButton>}
        {can && about && <IconButton label="More about this chat" onClick={() => setSheet("menu")}><DotsThree size={24} weight="bold" /></IconButton>}
      </Top>
      <main ref={scroller} onScroll={({ currentTarget: el }) => (atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
        {!chat ? <p className="text-soft">Loading</p> : (
          <>
            {chat.earlier && <button type="button" onClick={() => ((fromEnd.current = scroller.current!.scrollHeight - scroller.current!.scrollTop), openChat(id, chat.items.length + STEP))} className="mb-4 h-11 w-full rounded-lg text-sm font-medium ring-1 ring-line ring-inset active:bg-ink/8">Show earlier messages</button>}
            <div className="space-y-4 border-l-[3px] pl-4" style={{ borderColor: color }}>
              {shown.map((i) => <Shown key={i.id} item={i} chat={id} />)}
              {status === "working" && <p role="status" className="animate-pulse text-sm font-medium text-soft">Working</p>}
              {chat.queued.map((q, at) => (
                <div key={`${at} ${q}`} className="ml-6 rounded-xl px-4 py-3 text-soft ring-1 ring-line">
                  <p className="mb-1 text-[13px] font-medium">{busy ? "Sends when it's done" : "Waiting to be sent"}</p>
                  <p className="whitespace-pre-wrap wrap-anywhere">{q}</p>
                  {can && (
                    <div className="mt-3 flex gap-2">
                      <button type="button" onClick={() => does({ t: "queue", id, at, text: q, now: false })} className={SMALL}>Remove</button>
                      {chat.now[at] && <button type="button" onClick={() => does({ t: "queue", id, at, text: q, now: true })} className={SMALL}>Send now</button>}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {error && <div className="mt-4"><Problem>{error}</Problem></div>}
          </>
        )}
      </main>
      {about?.held && <Held about={about} waiting={chat!.queued.length} go={() => does({ t: "go", id })} />}
      <Box placeholder="Message" chat={id} blocked={!chat} send={(text, files) => ((atEnd.current = true), attempt(ask({ t: "send", id, text, ...(files.length && { files }) })))} stop={busy ? () => does({ t: "stop", id }) : undefined} />
      {about ? <Setup about={about} open={() => setSheet("setup")} /> : <div className="h-3 shrink-0" />}
      <div className="h-[env(safe-area-inset-bottom)] shrink-0" />
      {about && sheet === "menu" && <Menu id={id} about={about} asides={chat!.items.length - shown.length} close={() => setSheet(undefined)} />}
      {about && sheet === "setup" && <SetupSheet id={id} about={about} close={() => setSheet(undefined)} />}
    </>
  );
}

/** Why it isn't going on by itself, with a way to have it carry on. */
function Held({ about: a, waiting, go }: { about: About; waiting: number; go: () => void }) {
  const [text, label] = {
    stopped: ["Stopped before it was finished", "Carry on"],
    limit: [a.until ? `Carries on at ${when(a.until)}, when its limit resets` : "Waits for its usage limit", "Try now"],
    cap: ["Reached its token limit", "Carry on"],
    queue: [`${waiting} ${waiting === 1 ? "message waits" : "messages wait"} to be sent`, "Send"],
  }[a.held!];
  return <div className="flex shrink-0 items-center gap-3 border-t border-line px-5 pt-2"><p className="min-w-0 flex-1 text-sm">{text}</p><button type="button" onClick={go} className={SMALL}>{label}</button></div>;
}

/** Nothing for an agent's own default, since its name says enough then. */
const modelName = (agentId: string, model: string) => (model ? (usePhone.getState().models[agentId]?.models.find((m) => m.id === model)?.name ?? (model === "auto" ? "Automatic" : model)) : "");

/** How the next message will be answered. Opens where that's changed. */
function Setup({ about: a, open }: { about: About; open: () => void }) {
  const agent = usePhone((s) => s.list!.agents.find((x) => x.id === a.agentId)?.name) ?? "Removed agent";
  usePhone((s) => s.models);
  const parts = [a.team ? "Team" : `${agent} ${modelName(a.agentId, a.model)}`.trim(), !a.team && a.effort && effortName(a.effort), MODES.find((m) => m.id === a.mode)?.name, a.plan && "Plan first"].filter(Boolean);
  return <button type="button" aria-label={`Change how it works: ${parts.join(", ")}`} onClick={open} className="mx-3 flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-left text-sm text-soft active:bg-ink/8"><span className="truncate">{parts.join(", ")}</span><CaretRight size={12} weight="bold" className="shrink-0" /></button>;
}

function SetupSheet({ id, about: a, close }: { id: string; about: About; close: () => void }) {
  const agents = usePhone((s) => s.list!.agents);
  const offers = usePhone((s) => s.models);
  const { busy, error, answer } = useAnswer();
  const set = (to: Extract<Parameters<typeof ask>[0], { t: "set" }>["to"]) => answer({ t: "set", id, to });
  return (
    <Sheet title="How it works" onClose={close}>
      <div className="space-y-4">
        <p className="text-sm text-soft">Counts from your next message.</p>
        {a.team ? <p>Several agents share this chat. Choose who does what in Foresail on your PC.</p> : (
          <>
            <Pick label="Agent" value={a.agentId} disabled={busy} onPick={(agentId) => set({ agentId, model: offers[agentId]?.usual ?? "" })}>
              {agents.filter((x) => x.ready || x.id === a.agentId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Pick>
            <Models models={offers[a.agentId]?.models ?? []} value={a.model} disabled={busy} onPick={(model) => set({ model })} />
            <Efforts efforts={a.efforts} value={a.effort} disabled={busy} onPick={(effort) => set({ effort })} />
          </>
        )}
        <Permission value={a.mode} disabled={busy} onPick={(mode) => set({ mode })} />
        <Switch label="Plan first" hint="Agrees on a plan before it changes anything" on={a.plan} onChange={(plan) => set({ plan })} />
        <Problem>{error}</Problem>
      </div>
    </Sheet>
  );
}

function Line({ icon, children, side, run, danger }: { icon: ReactNode; children: ReactNode; side?: string; run: () => void; danger?: boolean }) {
  return <button type="button" onClick={run} className={`flex min-h-12 w-full items-center gap-3 rounded-lg text-left font-medium active:bg-ink/8 ${danger ? "text-cut" : ""}`}>{icon}<span className="min-w-0 flex-1 truncate">{children}</span>{side && <span className="text-sm font-normal text-soft">{side}</span>}</button>;
}

function Menu({ id, about: a, asides, close }: { id: string; about: About; asides: number; close: () => void }) {
  const color = useColor(a.agentId);
  const { busy, error, answer } = useAnswer();
  const [doing, setDoing] = useState<"rename" | "delete">();
  const [title, setTitle] = useState(a.title);
  const set = (to: Extract<Parameters<typeof ask>[0], { t: "set" }>["to"]) => answer({ t: "set", id, to }, close);
  const working = a.status === "working" || a.status === "waiting";
  if (doing === "rename")
    return (
      <Sheet key="rename" title="Rename chat" onClose={close}>
        <form onSubmit={(e) => (e.preventDefault(), set({ title }))} className="space-y-3">
          <input autoFocus value={title} aria-label="Name" onChange={(e) => setTitle(e.target.value)} className="h-12 w-full rounded-lg bg-raised px-4 ring-1 ring-line ring-inset focus:ring-ink/50" />
          <Problem>{error}</Problem>
          <div className="flex"><button type="submit" disabled={busy || !title.trim()} className={SOLID}>Rename</button></div>
        </form>
      </Sheet>
    );
  if (doing === "delete")
    return (
      <Sheet key="delete" title="Delete this chat?" onClose={close}>
        <p className="mb-4 text-soft">Its subchats go too, and it can't be brought back. Files the agent changed stay as they are.</p>
        <Problem>{error}</Problem>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={close} className={PLAIN}>Keep it</button>
          <button type="button" disabled={busy} onClick={() => answer({ t: "delete", id }, () => (close(), history.back()))} className={`${PLAIN} text-cut`}>Delete</button>
        </div>
      </Sheet>
    );
  return (
    <Sheet key="menu" title={a.title} onClose={close}>
      <Line icon={<ChatCircleDots size={20} />} side={asides ? String(asides) : undefined} run={() => (close(), go({ at: "side", id }))}>Ask on the side</Line>
      {a.helpers && <Line icon={<TreeStructure size={20} />} side={a.helpers.working ? `${a.helpers.working} working` : a.helpers.all ? String(a.helpers.all) : undefined} run={() => (close(), go({ at: "helpers", id }))}>Subagents</Line>}
      {a.pr && <Line icon={<ArrowSquareOut size={20} />} side={a.pr.state.toLowerCase()} run={() => window.open(a.pr!.url, "_blank", "noopener")}>Pull request {a.pr.number}</Line>}
      <Line icon={<PencilSimple size={20} />} run={() => setDoing("rename")}>Rename</Line>
      {!a.settled && <Line icon={a.pinned ? <PushPinSlash size={20} /> : <PushPin size={20} />} run={() => set({ pinned: !a.pinned })}>{a.pinned ? "Unpin" : "Pin to top"}</Line>}
      <Line icon={<Archive size={20} />} run={() => set({ settled: !a.settled })}>{a.settled ? "Take out of archive" : "Archive"}</Line>
      <Line icon={<Trash size={20} />} run={() => setDoing("delete")} danger>Delete</Line>
      <Problem>{error}</Problem>
      {(a.used > 0 || a.filled) && (
        <section aria-label="Tokens" className="mt-3 space-y-2 border-t border-line pt-4 text-sm">
          {a.filled && <p className="flex justify-between gap-3"><span>It reads for each step</span><span className="tabular-nums">{count(a.filled.size)}{a.filled.room ? ` of ${count(a.filled.room)}` : ""} tokens</span></p>}
          {a.filled?.room ? <Bar used={(a.filled.size / a.filled.room) * 100} color={color} /> : null}
          {a.used > 0 && <p className="flex justify-between gap-3"><span>Used in this chat</span><span className="tabular-nums">{count(a.used)} tokens</span></p>}
          {a.filled && !working && <Line icon={<ArrowsInSimple size={20} />} run={() => answer({ t: "send", id, text: "/compact" }, close)}>Shrink to a short summary</Line>}
        </section>
      )}
    </Sheet>
  );
}
