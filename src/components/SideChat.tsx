import { docOf } from "../lib/windows";
import { ArrowBendUpLeft, ArrowUp, Check, Trash, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { askAside, sendToMain } from "../lib/runner";
import { patchThread, useStore } from "../lib/store";
import type { Head } from "../lib/types";
import { Prose, Typed } from "./Prose";
import { IconButton, sends, WorkingText } from "./ui";

/** Questions on the side. The agent knows the thread, but the thread only hears about these when something is sent over. */
export function SideChat({ thread }: { thread: Head }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const agent = useStore((s) => s.agents.find((a) => a.id === thread.agentId));
  const all = useStore((s) => s.threads.find((t) => t.id === thread.id)?.items);
  const items = useMemo(() => (all ?? []).filter((i) => i.kind === "aside"), [all]);
  const busy = items.some((i) => i.state === "running");
  const able = !!agent;

  const close = () => {
    useStore.setState({ aside: null });
    docOf(thread.id).querySelector<HTMLElement>(`[data-pane="${thread.id}"] [data-composer] textarea`)?.focus();
  };
  const ask = () => {
    if (!text.trim() || busy || !able) return;
    askAside(thread.id, text.trim());
    setText("");
  };

  useEffect(() => input.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);
  useLayoutEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [items.length, items.at(-1)?.state, items.at(-1)?.sent]);

  return (
    <motion.aside
      aria-label="Side chat"
      className="z-20 h-full shrink-0 overflow-hidden max-[1100px]:absolute max-[1100px]:right-0 max-[1100px]:bottom-0 max-[1100px]:h-[calc(100%-52px)] max-[1100px]:shadow-lift"
      initial={{ width: 0 }} animate={{ width: 400 }} exit={{ width: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 42 }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}
    >
      <div className="flex h-full w-[400px] flex-col pr-3 pb-3">
        <div className="flex min-h-0 flex-1 flex-col rounded-2xl bg-raised ring-1 ring-line ring-inset">
          <div className="flex items-center gap-1 py-3 pr-3 pl-5">
            <h2 className="flex-1 font-semibold">Side chat</h2>
            {items.length > 0 && !busy && <IconButton label="Clear side chat" onClick={() => (patchThread(thread.id, (t) => ({ items: t.items.filter((i) => i.kind !== "aside") })), input.current?.focus())}><Trash size={17} /></IconButton>}
            <IconButton label="Close side chat (Esc)" onClick={close}><X size={17} /></IconButton>
          </div>
          <div ref={list} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-5">
            {!items.length && <p className="text-sm leading-relaxed text-soft">Ask anything about this chat. {agent?.name ?? "The agent"} knows what's been said, keeps working in the meantime, and won't see these questions there unless you send one over.</p>}
            {items.map((i) => (
              <div key={i.id}>
                <div className="prose-agent ml-auto w-fit max-w-[85%] rounded-xl bg-ink/6 px-4 py-2.5 leading-relaxed break-words"><Typed text={i.question} /></div>
                {i.state === "running" ? <p role="status" className="mt-2 text-sm"><WorkingText /></p> : i.state === "failed" ? <p className="mt-2 text-sm text-cut">{i.answer}</p> : i.answer && <div className="prose-agent mt-2 text-[15px]"><Prose text={i.answer} /></div>}
                {i.sent ? <p role="status" className="mt-2 flex items-center gap-1.5 text-sm text-soft"><Check size={14} />Sent to the main chat</p>
                  : i.state === "done" && <button type="button" onClick={() => sendToMain(thread.id, i.id)} className="mt-2 -ml-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-soft transition hover:bg-ink/6 hover:text-ink"><ArrowBendUpLeft size={14} />Send to main chat</button>}
              </div>
            ))}
          </div>
          <div className="m-3 mt-0 flex items-end gap-2 rounded-xl bg-ground py-1.5 pr-1.5 pl-3.5 ring-1 ring-line ring-inset focus-within:ring-ink/40">
            <textarea
              ref={input}
              rows={1}
              value={text}
              disabled={!able}
              aria-label="Ask on the side"
              placeholder={able ? (items.length ? "Ask a follow-up" : "Ask on the side") : "Pick an agent for this chat first"}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || !sends(e)) return;
                e.preventDefault();
                ask();
              }}
              className="min-w-0 flex-1 resize-none self-center bg-transparent py-1 text-[15px] leading-relaxed outline-none select-text"
            />
            <button type="button" aria-label="Ask" disabled={!text.trim() || busy || !able} onClick={ask} className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-on-accent transition hover:opacity-85 disabled:bg-ink/12 disabled:text-soft"><ArrowUp size={16} weight="bold" /></button>
          </div>
        </div>
      </div>
    </motion.aside>
  );
}
