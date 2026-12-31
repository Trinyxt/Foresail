/** A chat's subagents, and all that one of them did. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HelperRow, HelperView } from "../lib/wire";
import { Fold, Shown } from "./Items";
import { look } from "./link";
import { go, Problem, said, SMALL, took, Top, useAnswer, Words } from "./parts";

const MAIN = "min-h-0 flex-1 overflow-y-auto overscroll-contain";

/** Asks again and again while it's on the screen, and never twice at once. */
function useWatch(ask: () => Promise<unknown>, every: number, on: unknown[]) {
  const [error, setError] = useState("");
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    let here = true;
    let timer = 0;
    const next = async () => {
      if (!document.hidden) await latest.current().then(() => here && setError(""), (e) => here && setError(said(e)));
      if (here) timer = window.setTimeout(next, every);
    };
    void next();
    return () => ((here = false), clearTimeout(timer));
  }, [every, ...on]);
  return error;
}

function Time({ row: h }: { row: HelperRow }) {
  const running = h.state === "running";
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const s = running ? Math.max(0, Math.round((Date.now() - h.startedAt) / 1000)) : h.seconds;
  return s === undefined ? null : <span className="tabular-nums">{took(s)}</span>;
}

function Stop({ row: h, chat }: { row: HelperRow; chat: string }) {
  const { busy, error, answer } = useAnswer();
  if (h.state !== "running" || !h.stoppable) return null;
  return <button type="button" disabled={busy} aria-label={`Stop subagent: ${h.task}`} onClick={() => answer({ t: "stopHelper", id: chat, item: h.id })} className={SMALL}>{error ? "Couldn't stop" : "Stop"}</button>;
}

const ENDED = { running: "Working", done: "Finished", failed: "Failed", stopped: "Stopped" };

export function Helpers({ id }: { id: string }) {
  const [all, setAll] = useState<HelperRow[]>();
  const working = all?.filter((h) => h.state === "running") ?? [];
  const error = useWatch(() => look<HelperRow[]>({ t: "helpers", id }).then(setAll), working.length ? 1500 : 4000, [id]);
  // The newest first, since those are the ones people come back for.
  const ended = all?.filter((h) => h.state !== "running").reverse() ?? [];
  return (
    <>
      <Top title="Subagents" hint={all?.length ? `${working.length} working, ${ended.length} finished` : undefined} />
      <main className={`${MAIN} px-3 py-3`}>
        <div className="px-2"><Problem>{error}</Problem></div>
        {!all && !error && <p className="px-2 text-soft">Loading</p>}
        {all && !all.length && <p className="px-2 text-soft">No subagents in this chat yet. When the agent starts one to do part of the work, it shows up here.</p>}
        {([["Working", working], ["Finished", ended]] as const).map(([name, some]) => some.length > 0 && (
          <section key={name} aria-label={name} className="mb-4">
            <h2 className="px-2 py-1.5 text-sm font-semibold text-soft">{name}</h2>
            <ul>
              {some.map((h) => (
                <li key={h.id} className="flex items-center gap-2">
                  <button type="button" onClick={() => go({ at: "helper", id, item: h.id })} className="min-h-14 min-w-0 flex-1 rounded-lg px-2 py-2.5 text-left active:bg-ink/8">
                    <span className="flex items-baseline gap-3"><span className="min-w-0 flex-1 truncate font-medium">{h.task || "Working on part of this"}</span><span className={`shrink-0 text-sm ${h.state === "failed" ? "text-cut" : "text-soft"}`}>{(h.state === "failed" || h.state === "stopped") && `${ENDED[h.state]}, `}<Time row={h} /></span></span>
                    {h.doing && <span className="line-clamp-2 text-sm text-soft wrap-anywhere">{h.doing}</span>}
                    {h.parent && <span className="block truncate text-[13px] text-soft">Started by {h.parent}</span>}
                  </button>
                  <Stop row={h} chat={id} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
    </>
  );
}

const STEP = 60;

export function Helper({ id, item }: { id: string; item: string }) {
  const [view, setView] = useState<HelperView>();
  const [count, setCount] = useState(STEP);
  const has = useRef<{ version: number; count: number }>(undefined);
  const scroller = useRef<HTMLElement>(null);
  const atEnd = useRef(true);
  const fromEnd = useRef<number | null>(null);
  const row = view?.row;
  const running = row?.state === "running";
  const error = useWatch(async () => {
    const got = await look<HelperView>({ t: "helper", id, item, count, have: has.current?.count === count ? has.current.version : undefined });
    if (!got.row) return;
    has.current = { version: got.version, count };
    setView(got);
  }, running ? 1000 : 4000, [id, item, count]);
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !row) return;
    // Follows along while it works. One that has finished is read from the top.
    if (first.current) (first.current = false), (atEnd.current = running);
    if (fromEnd.current !== null) (el.scrollTop = el.scrollHeight - fromEnd.current), (fromEnd.current = null);
    else if (atEnd.current && running) el.scrollTop = el.scrollHeight;
  }, [view]);
  return (
    <>
      <Top title={row?.task || "Subagent"} hint={row && [ENDED[row.state], row.type !== "general-purpose" && row.type].filter(Boolean).join(", ")}>
        {row && <span className="px-2 text-sm text-soft"><Time row={row} /></span>}
        {row && <Stop row={row} chat={id} />}
      </Top>
      <main ref={scroller} onScroll={({ currentTarget: el }) => (atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80)} className={`${MAIN} space-y-4 px-5 py-5`}>
        <Problem>{error}</Problem>
        {!row && !error && <p className="text-soft">Loading</p>}
        {row && (
          <>
            {view!.prompt && <Fold label="What it was asked" peek={view!.prompt}><Words text={view!.prompt} typed /></Fold>}
            {view!.earlier && <button type="button" onClick={() => ((fromEnd.current = scroller.current!.scrollHeight - scroller.current!.scrollTop), setCount(count + STEP * 2))} className="h-11 w-full rounded-lg text-sm font-medium ring-1 ring-line ring-inset active:bg-ink/8">Show earlier steps</button>}
            {view!.steps!.map((s) => <Shown key={s.id} item={s} chat={id} />)}
            {view!.reply && <Words text={view!.reply} />}
            {running ? <p role="status" className="animate-pulse text-sm font-medium text-soft">{view!.steps!.length ? "Working" : "Starting"}</p> : !view!.steps!.length && !view!.reply && <p className="text-soft">It did nothing that can be shown.</p>}
          </>
        )}
      </main>
    </>
  );
}
