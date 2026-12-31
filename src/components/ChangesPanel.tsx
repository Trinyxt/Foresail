import { ArrowsClockwise, CaretRight, ChatText, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addComment, commentsMessage, commentsOf, linesOf, patchComment, placeOf, removeComments, useComments, type Comment } from "../lib/comments";
import { native, type Change } from "../lib/native";
import { changesOf, fileIn, othersOf, partsOf, type Changed } from "../lib/spaces";
import { sendTyped } from "../lib/runner";
import { useStore } from "../lib/store";
import type { Head } from "../lib/types";
import Counter from "./bits/Counter";
import { Online } from "./Online";
import { Button, IconButton, sends } from "./ui";

export const count = (patch: string, sign: "+" | "-") => patch.split("\n").filter((l) => l[0] === sign && !l.startsWith(sign.repeat(3))).length;

export function ChangesPanel({ thread, onClose = () => useStore.setState({ panel: false }) }: { thread: Head; onClose?: () => void }) {
  const [changes, setChanges] = useState<Changed[] | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");

  const folders = [thread.cwd, ...othersOf(thread).map((p) => p.path)].join("\n");
  const [looked, setLooked] = useState({ ask: false });
  const refresh = useCallback(async (ask = false) => (setLooked({ ask }), setChanges(await changesOf(thread))), [folders]);
  const several = folders.includes("\n");
  const problem = (error: string) => (/not a git repository/i.test(error) ? "This folder doesn't use Git yet, so there's nothing to compare against." : error);
  /** What the agent knows a file by. */
  const known = (c: Changed, path: string) => fileIn(thread.cwd, c.root, path);
  const all = changes?.flatMap((c) => c.changes) ?? [];

  const comments = useComments(thread.id);
  const written = comments.filter((c) => c.words.trim());
  const adrift = changes ? comments.filter((c) => !changes.some((f) => f.changes.some((x) => known(f, x.path) === c.path))) : [];
  const busy = thread.status === "working" || thread.status === "waiting";
  const sendAll = () => {
    const all = commentsOf(thread.id).filter((c) => c.words.trim());
    if (!all.length) return;
    sendTyped(thread.id, commentsMessage(all));
    removeComments(thread.id, all.map((c) => c.id));
  };

  const steps = useStore((s) => s.threads.find((t) => t.id === thread.id)?.items.length);
  // Agents change files as they go, so look again after every step.
  useEffect(() => {
    const t = setTimeout(refresh, 250);
    return () => clearTimeout(t);
  }, [refresh, thread.status, steps]);

  const commit = async () => {
    const done: string[] = [];
    try {
      for (const { part } of changes?.filter((c) => c.changes.length) ?? []) {
        await native.commit(part.path, message.trim()).catch((e) => { throw several ? `${part.name}: ${e}${done.length ? ` (Committed in ${done.join(", ")}.)` : ""}` : e; });
        done.push(part.name);
      }
      setMessage("");
      setNote(several ? `Committed in ${done.join(", ")}.` : "Committed.");
    } catch (e) {
      setNote(String(e));
    }
    refresh();
  };

  const added = all.reduce((n, c) => n + count(c.patch, "+"), 0);
  const removed = all.reduce((n, c) => n + count(c.patch, "-"), 0);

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
            {!!all.length && (
              <span className="flex gap-2 text-sm font-medium">
                <Counter value={added} prefix="+" fontSize={14} fontWeight={500} textColor="var(--add)" />
                <Counter value={removed} prefix="−" fontSize={14} fontWeight={500} textColor="var(--cut)" />
              </span>
            )}
            <span className="flex-1" />
            <IconButton label="Check again" onClick={() => refresh(true)}><ArrowsClockwise size={16} /></IconButton>
            <IconButton label="Close changes (Ctrl+D)" onClick={onClose}><X size={16} /></IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-3">
            {!several && changes?.[0]?.error ? <p className="px-5 text-sm text-soft">{problem(changes[0].error)}</p> : changes && !all.length && <p className="px-5 text-sm text-soft">No uncommitted changes. Files the agent edits show up here.</p>}
            {adrift.map((c) => <CommentBox key={c.id} threadId={thread.id} comment={c} lost={c.path} />)}
            {changes?.map((c, n) => (several ? c.changes.length > 0 || c.error : true) && (
              <section key={c.part.path} aria-label={several ? c.part.name : undefined}>
                {several && <h3 title={c.part.path} className="px-5 pt-3 pb-1 text-sm font-semibold">{c.part.name}</h3>}
                {several && c.error && <p className="px-5 pb-1 text-sm text-soft">{problem(c.error)}</p>}
                {c.changes.map((x, i) => <File key={x.path} change={x} known={known(c, x.path)} startOpen={i + changes.slice(0, n).reduce((sum, b) => sum + b.changes.length, 0) < 4} threadId={thread.id} />)}
              </section>
            ))}
          </div>
          {written.length > 0 && (
            <div className="flex items-center gap-3 border-t border-line py-3 pr-3 pl-5">
              <p className="min-w-0 flex-1 text-sm">{written.length === 1 ? "1 comment" : `${written.length} comments`}{busy && <span className="text-soft">, sent when the agent is done</span>}</p>
              <Button solid onClick={sendAll}>{written.length === 1 ? "Send comment" : "Send comments"}</Button>
            </div>
          )}
          {!!all.length && (
            <form className="flex gap-2 border-t border-line p-3" onSubmit={(e) => (e.preventDefault(), commit())}>
              <input value={message} onChange={(e) => (setMessage(e.target.value), setNote(""))} aria-label="Commit message" placeholder="Describe these changes" className="h-9 min-w-0 flex-1 rounded-lg bg-ground px-3 text-sm ring-1 ring-line ring-inset focus:ring-ink/50" />
              <Button solid type="submit" disabled={!message.trim() || thread.status === "working"}>Commit all</Button>
            </form>
          )}
          {note && <p role="status" className="px-5 pb-3 text-sm text-soft">{note}</p>}
          {partsOf(thread).map((p) => <Online key={p.path} part={p} name={several ? p.name : undefined} threadId={thread.id} busy={busy} looked={looked} />)}
        </div>
      </div>
    </motion.aside>
  );
}

/** What you have to say about one line. */
function CommentBox({ threadId, comment: c, lost }: { threadId: string; comment: Comment; /** Where it was, when that line isn't there any more. */ lost?: string }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const before = useRef(c.words);
  const patch = (to: Partial<Comment>) => patchComment(threadId, c.id, to);
  const remove = () => removeComments(threadId, [c.id]);
  const keep = () => (c.words.trim() ? patch({ editing: false }) : remove());
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [c.words, c.editing]);
  return (
    // Stays in view while long lines are scrolled sideways.
    <div className="sticky left-0 w-[426px] px-5 py-2 font-sans whitespace-normal">
      <div className="rounded-lg bg-raised p-3 text-sm ring-1 ring-line focus-within:ring-ink/40">
        {lost && <p className="mb-1.5 text-[13px] leading-snug text-soft">This line in <span className="font-medium break-all">{lost}</span> has changed since: <span className="font-mono text-[12.5px] break-all">{c.text.trim().slice(0, 120)}</span></p>}
        {c.editing ? (
          <>
            <textarea
              ref={input}
              autoFocus
              rows={1}
              value={c.words}
              aria-label={`Comment on line ${c.number}`}
              placeholder="What should change here?"
              onFocus={() => (before.current = c.words)}
              onChange={(e) => patch({ words: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (sends(e)) keep();
                else if (e.key === "Escape") before.current.trim() ? patch({ words: before.current, editing: false }) : remove();
                else return;
                e.preventDefault();
                e.stopPropagation();
              }}
              className="block w-full resize-none bg-transparent leading-relaxed select-text"
            />
            <div className="mt-2 flex justify-end gap-2">
              <Button className="h-8!" onClick={remove}>{before.current ? "Remove" : "Cancel"}</Button>
              <Button className="h-8!" solid disabled={!c.words.trim()} onClick={keep}>Add comment</Button>
            </div>
          </>
        ) : (
          <div className="flex items-start gap-1">
            <button type="button" title="Edit comment" onClick={() => patch({ editing: true })} className="min-w-0 flex-1 rounded text-left leading-relaxed break-words whitespace-pre-wrap">{c.words}</button>
            <IconButton label="Remove comment" className="-my-0.5 size-7!" onClick={remove}><X size={14} /></IconButton>
          </div>
        )}
      </div>
    </div>
  );
}

/** With `threadId`, its lines can be commented on. */
export function File({ change, known = change.path, startOpen, threadId = "" }: { change: Change; /** What the agent knows it by, when that's longer. */ known?: string; startOpen: boolean; threadId?: string }) {
  const [open, setOpen] = useState(startOpen);
  const slash = change.path.lastIndexOf("/") + 1;
  const lines = useMemo(() => linesOf(change.patch), [change.patch]);
  const all = useComments(threadId);
  const mine = all.filter((c) => c.path === known).map((c) => ({ c, at: placeOf(c, lines) }));
  const shown = (at: number) => at >= 0 && at < 1500;
  return (
    <section>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-5 py-2 text-left text-sm hover:bg-ink/5">
        <CaretRight size={12} className={`shrink-0 text-soft transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex min-w-0 flex-1">
          <span className="truncate text-soft">{change.path.slice(0, slash)}</span>
          <span className="shrink-0 font-medium">{change.path.slice(slash)}</span>
        </span>
        {mine.length > 0 && <span className="flex shrink-0 items-center gap-1 text-[13px] text-soft" title={mine.length === 1 ? "1 comment" : `${mine.length} comments`}><ChatText size={14} /> {mine.length}</span>}
        {change.added && <span className="text-[13px] text-soft">New</span>}
        <span className="text-[13px] font-medium text-add tabular-nums">+{count(change.patch, "+")}</span>
        <span className="text-[13px] font-medium text-cut tabular-nums">−{count(change.patch, "-")}</span>
      </button>
      {open && (
        <div className="overflow-x-auto py-1 font-mono text-[12.5px] leading-[1.65] select-text">
          <div className="w-max min-w-full">
            {!lines.length && <p className="px-5 font-sans text-sm text-soft">This file can't be shown as text.</p>}
            {mine.filter((m) => !shown(m.at)).map(({ c }) => <CommentBox key={c.id} threadId={threadId} comment={c} lost={c.path} />)}
            {lines.slice(0, 1500).map((l, i) => {
              if (!l) return i ? <div key={i} className="my-1 h-px bg-line" /> : null;
              const tone = l.sign === "+" ? "bg-add/12" : l.sign === "-" ? "bg-cut/12" : "text-soft";
              return (
                <div key={i}>
                  <div className={`group/line px-5 whitespace-pre ${tone}`}>
                    <span className="relative mr-3 inline-block w-2 select-none">
                      {l.sign === "-" ? "−" : l.sign}
                      {threadId && (
                        <button type="button" aria-label={`Comment on line ${l.number}`} title="Comment on this line" onClick={() => addComment(threadId, known, l)} className="absolute top-1/2 -left-1.5 grid size-5 -translate-y-1/2 place-items-center rounded bg-accent text-on-accent opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100">
                          <ChatText size={13} weight="fill" />
                        </button>
                      )}
                    </span>
                    {l.text || " "}
                  </div>
                  {mine.filter((m) => m.at === i).map(({ c }) => <CommentBox key={c.id} threadId={threadId} comment={c} />)}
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
