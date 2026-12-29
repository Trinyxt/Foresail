import { useEffect, useRef, useState } from "react";
import type { Undo } from "../lib/native";
import { othersOf, partsOf, within } from "../lib/spaces";
import { useStore } from "../lib/store";
import { applyUndo, planUndo } from "../lib/undo";
import { Button } from "./ui";

export function UndoDialog() {
  const undoing = useStore((s) => s.undoing);
  return undoing ? <Dialog key={undoing.itemId} {...undoing} /> : null;
}

const close = () => useStore.setState({ undoing: null });
const DOES = { changed: "Goes back", added: "Gets deleted", deleted: "Comes back" };
const key = (f: Undo) => `${f.root}/${f.path}`;

function Dialog({ threadId, itemId }: { threadId: string; itemId: string }) {
  const root = useRef<HTMLDialogElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const item = useStore((s) => s.threads.find((t) => t.id === threadId)?.items.find((i) => i.id === itemId));
  const crowded = useStore((s) => {
    const mine = s.threads.find((t) => t.id === threadId);
    const paths = mine ? partsOf(mine, s.projects).map((p) => p.path) : [];
    return s.threads.some((t) => t.id !== threadId && (t.status === "working" || t.status === "waiting") && partsOf(t, s.projects).some((p) => paths.includes(p.path)));
  });
  const [files, setFiles] = useState<Undo[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const thread = useStore((s) => s.threads.find((t) => t.id === threadId));
  /** Which project a file is in, when the chat works in several. */
  const inside = (f: Undo) => (thread && othersOf(thread).length ? partsOf(thread).find((p) => within(p.path, f.root) || within(f.root, p.path))?.name : undefined);
  const redo = item?.kind === "undo" && !item.redo;
  const word = redo ? "Redo" : "Undo";
  const picked = files?.filter((f) => !off.has(key(f))) ?? [];
  const touched = files?.some((f) => f.touched);

  useEffect(() => {
    if (!root.current?.open) root.current?.showModal();
    let gone = false;
    planUndo(threadId, itemId).then(
      (all) => {
        if (gone) return;
        setFiles(all);
        setOff(new Set(all.filter((f) => f.touched).map(key)));
      },
      (e) => gone || (setFiles([]), setError(`Couldn't work out what changed. ${e}`)),
    );
    return () => void (gone = true);
  }, []);
  useEffect(() => {
    if (files?.length) yes.current?.focus();
  }, [files]);

  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      await applyUndo(threadId, itemId, picked);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const toggle = (f: Undo) => setOff((now) => {
    const next = new Set(now);
    if (!next.delete(key(f))) next.add(key(f));
    return next;
  });

  return (
    <dialog
      ref={root}
      aria-labelledby="undo-title"
      onClose={close}
      onCancel={(e) => busy && e.preventDefault()}
      onPointerDown={(e) => e.target === e.currentTarget && !busy && close()}
      className="m-auto w-[min(520px,calc(100vw-48px))] rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <div className="p-5">
        <h2 id="undo-title" className="text-lg font-semibold tracking-tight">{word} changes?</h2>
        {item?.kind === "user" ? (
          <p className="mt-2 text-sm leading-relaxed text-soft">Files go back to how they were before <span className="font-medium break-words text-ink">{item.text.split("\n")[0].slice(0, 90) || "this message"}</span></p>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-soft">{item?.kind === "kept" ? `Files in ${item.project} go back to how they were before you kept this version.` : item?.kind === "step" ? "Files go back to how they were before the check." : redo ? "The changes you undid are put back in." : "Files go back to how they were before you redid the changes."}</p>
        )}
        {!files ? (
          <p role="status" className="mt-4 text-sm text-soft">Looking at what changed</p>
        ) : files.length ? (
          <ul aria-label="Files" className="mt-4 max-h-72 overflow-y-auto rounded-lg bg-sunk py-1.5">
            {files.map((f) => (
              <li key={key(f)}>
                <label className="flex items-start gap-3 px-3 py-1.5 text-sm hover:bg-ink/6">
                  <input type="checkbox" disabled={busy} checked={!off.has(key(f))} onChange={() => toggle(f)} className="mt-0.5 size-4 shrink-0 accent-accent" />
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-[13px] break-all">{inside(f) && <span className="text-soft">{inside(f)}/</span>}{f.path}</span>
                    {f.touched && <span className="block text-[13px] text-soft">Also changed by you or another chat</span>}
                  </span>
                  <span className={`shrink-0 text-[13px] leading-5 ${f.kind === "added" ? "text-cut" : "text-soft"}`}>{DOES[f.kind]}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          !error && <p className="mt-4 text-sm">Nothing to {word.toLowerCase()}. The files are already like that.</p>
        )}
        {touched && <p className="mt-3 text-[13px] leading-relaxed text-soft">Files someone else changed too are left out unless you tick them, because those edits would go as well.</p>}
        {crowded && <p className="mt-3 text-[13px] leading-relaxed text-soft">Another chat is working in this folder right now.</p>}
        {!!files?.length && <p className="mt-3 text-[13px] leading-relaxed text-soft">Commits stay. Files that git ignores or that are over 25 MB aren't included.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-cut">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button disabled={busy} onClick={close}>{files && !files.length ? "Close" : "Cancel"}</Button>
          {!!files?.length && <button ref={yes} type="button" disabled={busy || !picked.length} onClick={apply} className="h-9 rounded-lg bg-accent px-3.5 text-sm font-medium text-on-accent transition hover:opacity-85 active:translate-y-px disabled:pointer-events-none disabled:opacity-40">{word} {picked.length} {picked.length === 1 ? "file" : "files"}</button>}
        </div>
      </div>
    </dialog>
  );
}
