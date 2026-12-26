import { ArrowsClockwise, CaretRight, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { native, type Change } from "../lib/native";
import { useStore } from "../lib/store";
import type { Head } from "../lib/types";
import Counter from "./bits/Counter";
import { Button, IconButton } from "./ui";

export const count = (patch: string, sign: "+" | "-") => patch.split("\n").filter((l) => l[0] === sign && !l.startsWith(sign.repeat(3))).length;

export function ChangesPanel({ thread }: { thread: Head }) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");

  const refresh = useCallback(async () => {
    try {
      setChanges(await native.changes(thread.cwd));
      setError("");
    } catch (e) {
      setChanges([]);
      setError(/not a git repository/i.test(String(e)) ? "This folder isn't a git repository, so there's nothing to compare against." : String(e));
    }
  }, [thread.cwd]);

  const steps = useStore((s) => s.threads.find((t) => t.id === thread.id)?.items.length);
  // Agents change files as they go, so look again after every step.
  useEffect(() => {
    const t = setTimeout(refresh, 250);
    return () => clearTimeout(t);
  }, [refresh, thread.status, steps]);

  const commit = async () => {
    try {
      await native.commit(thread.cwd, message.trim());
      setMessage("");
      setNote("Committed.");
      refresh();
    } catch (e) {
      setNote(String(e));
    }
  };

  const added = changes?.reduce((n, c) => n + count(c.patch, "+"), 0) ?? 0;
  const removed = changes?.reduce((n, c) => n + count(c.patch, "-"), 0) ?? 0;

  return (
    <motion.aside
      aria-label="Changes"
      className="z-20 h-full shrink-0 overflow-hidden max-[1100px]:absolute max-[1100px]:right-0 max-[1100px]:bottom-0 max-[1100px]:h-[calc(100%-52px)] max-[1100px]:shadow-lift"
      initial={{ width: 0 }} animate={{ width: 440 }} exit={{ width: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 42 }}
    >
      <div className="flex h-full w-[440px] flex-col pr-3 pb-3">
        <div className="flex min-h-0 flex-1 flex-col rounded-2xl bg-raised ring-1 ring-line ring-inset">
          <div className="flex items-center gap-3 py-3 pr-3 pl-5">
            <h2 className="font-semibold">Changes</h2>
            {!!changes?.length && (
              <span className="flex gap-2 text-sm font-medium">
                <Counter value={added} prefix="+" fontSize={14} fontWeight={500} textColor="var(--add)" />
                <Counter value={removed} prefix="−" fontSize={14} fontWeight={500} textColor="var(--cut)" />
              </span>
            )}
            <span className="flex-1" />
            <IconButton label="Check again" onClick={refresh}><ArrowsClockwise size={16} /></IconButton>
            <IconButton label="Close changes (Ctrl+D)" onClick={() => useStore.setState({ panel: false })}><X size={16} /></IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-3">
            {error ? <p className="px-5 text-sm text-soft">{error}</p> : changes?.length === 0 && <p className="px-5 text-sm text-soft">No uncommitted changes. Files the agent edits show up here.</p>}
            {changes?.map((c, i) => <File key={c.path} change={c} startOpen={i < 4} />)}
          </div>
          {!!changes?.length && (
            <form className="flex gap-2 border-t border-line p-3" onSubmit={(e) => (e.preventDefault(), commit())}>
              <input value={message} onChange={(e) => (setMessage(e.target.value), setNote(""))} aria-label="Commit message" placeholder="Describe these changes" className="h-9 min-w-0 flex-1 rounded-lg bg-ground px-3 text-sm ring-1 ring-line ring-inset focus:ring-ink/50" />
              <Button solid type="submit" disabled={!message.trim() || thread.status === "working"}>Commit all</Button>
            </form>
          )}
          {note && <p role="status" className="px-5 pb-3 text-sm text-soft">{note}</p>}
        </div>
      </div>
    </motion.aside>
  );
}

export function File({ change, startOpen }: { change: Change; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const slash = change.path.lastIndexOf("/") + 1;
  const at = change.patch.indexOf("@@");
  const lines = at < 0 ? [] : change.patch.slice(at).split("\n");
  return (
    <section>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-5 py-2 text-left text-sm hover:bg-ink/5">
        <CaretRight size={12} className={`shrink-0 text-soft transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex min-w-0 flex-1">
          <span className="truncate text-soft">{change.path.slice(0, slash)}</span>
          <span className="shrink-0 font-medium">{change.path.slice(slash)}</span>
        </span>
        {change.added && <span className="text-[13px] text-soft">New</span>}
        <span className="text-[13px] font-medium text-add tabular-nums">+{count(change.patch, "+")}</span>
        <span className="text-[13px] font-medium text-cut tabular-nums">−{count(change.patch, "-")}</span>
      </button>
      {open && (
        <div className="overflow-x-auto py-1 font-mono text-[12.5px] leading-[1.65] select-text">
          <div className="w-max min-w-full">
            {!lines.length && <p className="px-5 font-sans text-sm text-soft">This file can't be shown as text.</p>}
            {lines.slice(0, 1500).map((l, i) => {
              if (l.startsWith("@@")) return i ? <div key={i} className="my-1 h-px bg-line" /> : null;
              const tone = l[0] === "+" ? "bg-add/12" : l[0] === "-" ? "bg-cut/12" : "text-soft";
              return (
                <div key={i} className={`px-5 whitespace-pre ${tone}`}>
                  <span className="mr-3 inline-block w-2 select-none">{l[0] === "-" ? "−" : l[0]}</span>
                  {l.slice(1) || " "}
                </div>
              );
            })}
            {lines.length > 1500 && <p className="px-5 pt-2 font-sans text-sm text-soft">{lines.length - 1500} more lines aren't shown.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
