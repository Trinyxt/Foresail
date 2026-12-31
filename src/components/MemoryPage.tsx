import { CaretRight, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { findMemory, memoryOf, tokensIn, type Memory } from "../lib/memory";
import { native } from "../lib/native";
import { clearMemory } from "../lib/notes";
import { isRemote } from "../lib/places";
import { useStore } from "../lib/store";
import type { Project } from "../lib/types";
import { count } from "../lib/usage";
import { Prose } from "./Prose";
import { ago, Button, SureButton } from "./ui";

/** What agents remember about a project and its owner, wherever each of them keeps it. */
export function MemoryPage({ project, picker, onNotes, onInstructions }: { project?: Project; picker: ReactNode; onNotes: () => void; onInstructions: () => void }) {
  const [all, setAll] = useState<Memory[]>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const general = useStore((s) => s.settings.instructions);
  const useNotes = useStore((s) => s.settings.notes);
  useEffect(() => {
    let here = true;
    setAll(undefined);
    setError("");
    memoryOf(project).then((m) => here && setAll(m), (e) => here && setError(String(e)));
    return () => void (here = false);
  }, [project?.id]);

  const shown = findMemory(all ?? [], query);
  const has = (text = "") => query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.toLowerCase().includes(w));
  const notes = (project?.notes ?? "").split("\n").filter((l) => l.trim() && has(l));
  const own = [["In every project", general] as const, [project ? `In ${project.name}` : "", project?.instructions ?? ""] as const].filter(([name, text]) => name && text.trim() && has(text));
  const of = (kind: Memory["kind"]) => shown.filter((m) => m.kind === kind);
  const [claude, codex, told] = [of("claude"), of("codex"), of("told")];
  const nothing = all && !shown.length && !notes.length && !own.length;
  return (
    <>
      <p className="mb-4 text-sm text-soft">What your agents know before you say anything: what they wrote down themselves, and what they were told. It's read from where each agent keeps it, and only Foresail's own notes can be cleared here.</p>
      {project && picker}
      <label className="mb-4 flex h-10 shrink-0 items-center gap-2 rounded-lg bg-ground px-3 text-soft ring-1 ring-line ring-inset focus-within:ring-ink/50">
        <MagnifyingGlass size={15} className="shrink-0" />
        <input aria-label="Search memory" placeholder="Search all of it" spellCheck={false} autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none select-text" />
      </label>
      {error && <p role="alert" className="mb-4 text-sm text-cut">{error}</p>}
      {!all && !error && <p role="status" className="text-sm text-soft">Looking</p>}
      {nothing && <p role="status" className="text-sm leading-relaxed text-soft">{query.trim() ? `Nothing in memory matches "${query.trim()}".` : "Nothing yet. Claude writes things down when they'll be useful later, or when you ask it to remember something."}</p>}
      {all && (
        <div className="space-y-6">
          {claude.length > 0 && <Part title="Claude remembers" hint="About this project. It reads the list in every chat, and the rest when it needs it.">{claude.map((m) => <Item key={m.path} memory={m} />)}</Part>}
          {codex.length > 0 && <Part title="Codex remembers" hint="In every project.">{codex.map((m) => <Item key={m.path} memory={m} />)}</Part>}
          {notes.length > 0 && (
            <Part title="Foresail's notes" hint={useNotes ? "Every agent starts a new chat in this project with these." : "Notes are turned off, so agents don't get these."} action={<div className="flex shrink-0 gap-2"><SureButton key={project?.id} label="Clear" sure="Clear these notes" onSure={() => project && clearMemory(project.id)} /><Button onClick={onNotes}>Change</Button></div>}>
              {notes.map((n, i) => <li key={i} className="px-3 py-1.5 text-sm leading-relaxed break-words select-text">{n}</li>)}
            </Part>
          )}
          {told.length > 0 && <Part title="Instruction files" hint="Read at the start of every chat.">{told.map((m) => <Item key={m.path} memory={m} />)}</Part>}
          {own.length > 0 && <Part title="Instructions from Foresail" hint="What you wrote in Settings. Every agent gets it." action={<Button onClick={onInstructions}>Change</Button>}>{own.map(([name, text]) => <Row key={name} title={name} about={text} size={text} body={<p className="text-sm leading-relaxed break-words whitespace-pre-wrap select-text">{text}</p>} />)}</Part>}
        </div>
      )}
      {project && isRemote(project.path) && <p className="mt-4 text-[13px] leading-snug text-soft">This project is on another computer, so instruction files in it aren't shown.</p>}
    </>
  );
}

function Part({ title, hint, action, children }: { title: string; hint: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-1.5 flex items-center gap-3">
        <div className="min-w-0 flex-1"><h4 className="text-sm font-semibold">{title}</h4><p className="text-[13px] leading-snug text-soft">{hint}</p></div>
        {action}
      </div>
      <ul className="rounded-lg bg-sunk p-1">{children}</ul>
    </section>
  );
}

const Item = ({ memory: m }: { memory: Memory }) => (
  <Row
    title={m.title}
    side={m.kind === "told" ? `${m.by}${m.everywhere ? ", everywhere" : ""}` : m.at ? ago(m.at) : ""}
    about={m.about}
    size={m.always ? m.body : undefined}
    body={
      <>
        <div className="prose-agent text-sm select-text"><Prose text={m.body} pictures={false} /></div>
        <div className="mt-3 flex items-center gap-3">
          <p className="min-w-0 flex-1 truncate text-[13px] text-soft" title={m.path}>{m.path}</p>
          <Button onClick={() => native.showPath(m.path).catch(() => {})}>Show file</Button>
        </div>
      </>
    }
  />
);

function Row({ title, side, about, size, body }: { title: string; side?: string; about: string; /** What every chat reads, to say how much that is. */ size?: string; body: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-ink/6">
        <span className="flex items-center gap-1.5">
          <span className="truncate font-medium">{title}</span>
          <CaretRight size={12} className={`shrink-0 text-soft transition-transform ${open ? "rotate-90" : ""}`} />
          <span className="ml-auto shrink-0 pl-3 text-[13px] text-soft">{[side, size && `about ${count(tokensIn(size))} tokens`].filter(Boolean).join(", ")}</span>
        </span>
        {about && !open && <span className="mt-0.5 line-clamp-2 leading-relaxed break-words text-soft">{about}</span>}
      </button>
      {open && <div className="px-3 pt-1 pb-3">{body}</div>}
    </li>
  );
}
