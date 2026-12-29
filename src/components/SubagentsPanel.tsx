import { docOf } from "../lib/windows";
import { ArrowLeft, CaretRight, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { doing, helpersIn, type Placed } from "../lib/helpers";
import { showSubagents, useStore } from "../lib/store";
import type { Head } from "../lib/types";
import { Prose } from "./Prose";
import { Entry, Fold, HelperTime, Inside, StopHelper } from "./ThreadView";
import { IconButton } from "./ui";

/** Every subagent of a chat, and all that one of them is doing once it's picked. */
export function SubagentsPanel({ thread }: { thread: Head }) {
  const all = helpersIn(useStore((s) => s.threads.find((t) => t.id === thread.id)?.items));
  const picked = useStore((s) => s.subagents?.helper);
  const one = all.find((p) => p.helper.id === picked);
  const box = useRef<HTMLElement>(null);
  const close = () => {
    showSubagents(null);
    docOf(thread.id).querySelector<HTMLElement>(`[data-pane="${thread.id}"] [data-composer] textarea`)?.focus();
  };
  // So Escape works, and the keyboard is where the reader is. Not while they're typing.
  useEffect(() => {
    if (docOf(thread.id).activeElement?.tagName !== "TEXTAREA") box.current?.focus({ preventScroll: true });
  }, [one?.helper.id]);

  return (
    <motion.aside
      ref={box}
      tabIndex={-1}
      aria-label="Subagents"
      className="z-20 h-full shrink-0 overflow-hidden outline-none max-[1100px]:absolute max-[1100px]:right-0 max-[1100px]:bottom-0 max-[1100px]:h-[calc(100%-52px)] max-[1100px]:shadow-lift"
      initial={{ width: 0 }} animate={{ width: 440 }} exit={{ width: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 42 }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}
    >
      <div className="flex h-full w-[440px] flex-col pr-3 pb-3">
        <div className="flex min-h-0 flex-1 flex-col rounded-2xl bg-raised ring-1 ring-line ring-inset">
          <div className={`flex items-center gap-1 py-3 pr-3 ${one ? "pl-3" : "pl-5"}`}>
            {one && <IconButton label={one.parent ? `Back to ${one.parent.task || "the subagent that started it"}` : "All subagents"} onClick={() => showSubagents(thread.id, one.parent?.id)}><ArrowLeft size={17} /></IconButton>}
            <h2 className="min-w-0 flex-1 truncate font-semibold" title={one?.helper.task}>{one ? one.helper.task || "Subagent" : "Subagents"}</h2>
            <IconButton label="Close subagents (Esc)" onClick={close}><X size={17} /></IconButton>
          </div>
          {one ? <One key={one.helper.id} {...one} threadId={thread.id} /> : <List all={all} threadId={thread.id} />}
        </div>
      </div>
    </motion.aside>
  );
}

function List({ all, threadId }: { all: Placed[]; threadId: string }) {
  if (!all.length) return <p className="px-5 text-sm leading-relaxed text-soft">No subagents in this chat yet. When the agent starts one to do part of the work, it shows up here.</p>;
  const working = all.filter((p) => p.helper.state === "running");
  // The newest first, since those are the ones people come back for.
  const ended = all.filter((p) => p.helper.state !== "running").reverse();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {[["Working", working] as const, ["Finished", ended] as const].map(([name, some]) => some.length > 0 && (
        <section key={name} aria-label={name} className="mb-3">
          <h3 className="px-3 pb-1 text-[13px] text-soft">{name}, {some.length}</h3>
          <ul>
            {some.map((p) => <Row key={p.helper.id} {...p} threadId={threadId} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Row({ helper, parent, threadId }: Placed & { threadId: string }) {
  return (
    <li className="flex items-start rounded-xl pr-2 text-sm hover:bg-ink/6">
      <button type="button" onClick={() => showSubagents(threadId, helper.id)} className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-left">
        <span className="flex items-center gap-1.5"><span className="min-w-0 truncate font-medium">{helper.task || "Working on part of this"}</span><CaretRight size={12} className="shrink-0 text-soft" /></span>
        <span className="mt-0.5 line-clamp-2 leading-relaxed break-words text-soft">{doing(helper)}</span>
        {parent && <span className="mt-0.5 block truncate text-[13px] text-soft">Started by {parent.task || "another subagent"}</span>}
      </button>
      <span className="flex min-h-10 shrink-0 items-center gap-1 pl-2"><HelperTime helper={helper} /><StopHelper helper={helper} threadId={threadId} /></span>
    </li>
  );
}

function One({ helper, threadId }: Placed & { threadId: string }) {
  const list = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  /** Where it was last scrolled to from here. */
  const put = useRef(0);
  const running = helper.state === "running";
  // Follows along, unless the reader has scrolled up. One that has finished is read from the top.
  useLayoutEffect(() => {
    const el = list.current!;
    // Less than that means the reader has just moved it, even if nobody has said so yet.
    if (!running || away || el.scrollTop < put.current - 4) return;
    el.scrollTop = el.scrollHeight;
    put.current = el.scrollTop;
  }, [helper, away]);
  return (
    <>
      <div className="flex min-h-8 items-center gap-2 border-b border-line px-5 pb-3 text-sm text-soft">
        <span className="min-w-0 flex-1 truncate">{running ? "Working" : { done: "Finished", failed: "Failed", stopped: "Stopped" }[helper.state as "done"]}{helper.type && helper.type !== "general-purpose" && `, ${helper.type}`}</span>
        <HelperTime helper={helper} short /><StopHelper helper={helper} threadId={threadId} />
      </div>
      <div
        ref={list}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          const far = scrollHeight - scrollTop - clientHeight > 8;
          if (!far) put.current = scrollTop;
          setAway(far);
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm"
      >
        <Inside.Provider value={true}>
          {helper.prompt && helper.prompt !== helper.task && <Fold title="What it was asked" body={helper.prompt} />}
          {helper.steps.map((s) => <Entry key={s.id} item={s} threadId={threadId} last={false} failed={false} />)}
          {helper.reply && <div className="prose-agent"><Prose text={helper.reply} /></div>}
          {!helper.steps.length && !helper.reply && <p className="text-soft">{running ? "Starting" : "It did nothing that can be shown."}</p>}
        </Inside.Provider>
      </div>
    </>
  );
}
