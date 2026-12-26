import { X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { modelsOf } from "../lib/catalog";
import { native, type Change } from "../lib/native";
import { threadById, useHeads, usePick, useStore } from "../lib/store";
import type { Head } from "../lib/types";
import { busy, keepVersion, versionsOf } from "../lib/versions";
import { count, File } from "./ChangesPanel";
import { Button, Dot, duration, IconButton } from "./ui";

export function CompareDialog() {
  const id = useStore((s) => s.comparing);
  return id ? <Dialog key={id} id={id} /> : null;
}

const close = () => useStore.setState({ comparing: null });

/** How long its last turns took together. */
const took = (id: string) => threadById(id)?.items.reduce((n, i) => n + (i.kind === "end" ? i.seconds : 0), 0) ?? 0;

function Dialog({ id }: { id: string }) {
  const root = useRef<HTMLDialogElement>(null);
  const { agents, catalogs, projects } = usePick("agents", "catalogs", "projects");
  const threads = useHeads();
  const [versions] = useState(() => versionsOf(id, threads, projects).map((t) => t.id));
  const shown = versions.flatMap((v) => threads.find((t) => t.id === v) ?? []);
  const [picked, setPicked] = useState(id);
  const [changes, setChanges] = useState<Record<string, Change[] | string>>({});
  const [archive, setArchive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const thread = shown.find((t) => t.id === picked);
  const project = projects.find((p) => p.id === thread?.projectId);
  const others = shown.filter((t) => t.id !== picked);
  const working = others.filter(busy).length;
  const mine = changes[picked];
  const name = (t: Head) => agents.find((a) => a.id === t.agentId)?.name ?? "Removed agent";
  const model = (t: Head) => t.model && (modelsOf(agents.find((a) => a.id === t.agentId), catalogs).find((m) => m.id === t.model)?.name ?? t.model);

  useEffect(() => {
    if (root.current?.open) return;
    root.current?.showModal();
    root.current?.querySelector<HTMLElement>("input:checked")?.focus();
  }, []);
  // Looked at again when one of them finishes.
  const states = shown.map((t) => `${t.id} ${t.status}`).join();
  useEffect(() => {
    let gone = false;
    for (const t of shown) {
      const path = projects.find((p) => p.id === t.projectId)?.path;
      if (path) native.versionChanges(t.cwd, path).catch((e) => `Couldn't read its changes. ${e}`).then((c) => gone || setChanges((now) => ({ ...now, [t.id]: c })));
    }
    return () => void (gone = true);
  }, [states]);

  const keep = async () => {
    setSaving(true);
    setError("");
    try {
      await keepVersion(picked, archive ? others.map((t) => t.id) : []);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };
  const sum = (c: Change[], sign: "+" | "-") => c.reduce((n, x) => n + count(x.patch, sign), 0);

  return (
    <dialog
      ref={root}
      aria-labelledby="compare-title"
      onClose={close}
      onCancel={(e) => saving && e.preventDefault()}
      onPointerDown={(e) => e.target === e.currentTarget && !saving && close()}
      className="m-auto h-[min(760px,calc(100vh-64px))] w-[min(960px,calc(100vw-48px))] overflow-hidden rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start gap-4 pt-5 pr-4 pl-6">
          <div className="min-w-0 flex-1">
            <h2 id="compare-title" className="text-lg font-semibold tracking-tight">{shown.length > 1 ? "Keep which version?" : "Keep this version?"}</h2>
            <p className="mt-1 text-sm text-soft">Its changes go into {project?.name}, uncommitted, next to any edits of your own.</p>
          </div>
          <IconButton label="Close (Esc)" disabled={saving} onClick={close}><X size={17} /></IconButton>
        </header>
        <div role="radiogroup" aria-label="Versions" className="flex shrink-0 gap-2 overflow-x-auto px-6 py-4">
          {shown.map((t) => {
            const c = changes[t.id];
            return (
              <label key={t.id} className="relative min-w-[190px] flex-1 rounded-xl px-4 py-3 text-sm ring-1 ring-line ring-inset hover:bg-ink/4 has-checked:bg-ink/6 has-checked:ring-2 has-checked:ring-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink">
                <input type="radio" name="version" disabled={saving} checked={t.id === picked} onChange={() => (setPicked(t.id), setError(""))} className="absolute inset-0 appearance-none outline-none" />
                <span className="flex items-center gap-2 font-semibold"><Dot color={agents.find((a) => a.id === t.agentId)?.color ?? "var(--line)"} /> <span className="truncate">{name(t)}</span></span>
                <span className="mt-0.5 block truncate text-[13px] text-soft">{[model(t), busy(t) ? "Still working" : took(t.id) ? duration(took(t.id)) : ""].filter(Boolean).join(", ") || "Default model"}</span>
                <span className="mt-2 flex gap-2 text-[13px] tabular-nums">
                  {!c ? <span className="text-soft">Looking</span> : typeof c === "string" ? <span className="text-cut">Can't be read</span> : !c.length ? <span className="text-soft">No changes</span> : <><span>{c.length} {c.length === 1 ? "file" : "files"}</span><span className="font-medium text-add">+{sum(c, "+")}</span><span className="font-medium text-cut">−{sum(c, "-")}</span></>}
                </span>
              </label>
            );
          })}
        </div>
        <div key={picked} className="min-h-0 flex-1 overflow-y-auto border-y border-line py-2">
          {typeof mine === "string" ? <p className="px-6 py-3 text-sm text-cut">{mine}</p> : mine?.length === 0 ? <p className="px-6 py-3 text-sm text-soft">This version didn't change any files.</p> : mine?.map((c, i) => <File key={c.path} change={c} startOpen={i < 4} />)}
        </div>
        {error && <p role="alert" className="max-h-28 shrink-0 overflow-y-auto px-6 pt-3 text-sm leading-relaxed break-words text-cut">{error}</p>}
        <footer className="flex shrink-0 items-center gap-2 px-6 py-4">
          <div className="min-w-0 flex-1 text-sm">
            {!!others.length && (
              <label className="flex w-fit items-center gap-2.5">
                <input type="checkbox" checked={archive} disabled={saving} onChange={(e) => setArchive(e.target.checked)} className="size-4 accent-ink" />
                <span>Archive the other {others.length === 1 ? "chat" : `${others.length} chats`}{working ? ` and stop ${working === 1 ? "the one" : "those"} still working` : ""}</span>
              </label>
            )}
          </div>
          <Button disabled={saving} onClick={close}>Cancel</Button>
          <Button solid disabled={saving || !thread || busy(thread) || !Array.isArray(mine) || !mine.length} onClick={keep}>Keep {thread ? `${name(thread)}'s version` : "it"}</Button>
        </footer>
      </div>
    </dialog>
  );
}
