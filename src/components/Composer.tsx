import { ArrowUp, CaretDown, FolderSimple, GitBranch, ListChecks, Paperclip, ShieldCheck, Stop } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AppCommand } from "../lib/commands";
import { attachFile, attachPath } from "../lib/files";
import { native } from "../lib/native";
import { unsent } from "../lib/runner";
import { go, useStore, usePick } from "../lib/store";
import { modelsOf, problemWith } from "../lib/catalog";
import { MODES, type Agent, type Attachment, type Message, type Mode } from "../lib/types";
import { FileChip } from "./FileChip";
import { ModelList } from "./ModelList";
import { Dot, IconButton, Option, Popover, sends } from "./ui";

export function Composer({ id, placeholder, controls, onSend, onStop, large, autoFocus = true, commands, onCommands }: {
  /** Whose unsent message this is. */
  id: string;
  placeholder: string;
  controls: ReactNode;
  onSend: (text: string, files: Attachment[]) => void | Promise<void>;
  onStop?: () => void;
  large?: boolean;
  autoFocus?: boolean;
  /** What "/" offers. */
  commands: () => AppCommand[];
  /** The list is about to be shown, so it can be brought up to date. */
  onCommands: () => void;
}) {
  const [{ text, files = [] }, setMessage] = useState<Message>(() => unsent.get(id) ?? { text: "" });
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const [at, setAt] = useState(0);
  // In split view, dropped files go to the chat that's in use.
  const active = useRef(autoFocus);
  active.current = autoFocus;
  const input = useRef<HTMLTextAreaElement>(null);
  const sendKeys = useStore((s) => (s.settings.sendWith === "enter" ? "Enter" : "Ctrl+Enter"));
  // Read again when a folder's own commands arrive.
  useStore((s) => s.commands);

  const typed = closed ? null : /^\/([\w:-]*)$/.exec(text)?.[1].toLowerCase();
  const matches = typed == null ? [] : commands().filter((c) => c.name.toLowerCase().includes(typed)).sort((x, y) => +y.name.toLowerCase().startsWith(typed) - +x.name.toLowerCase().startsWith(typed));
  const listed = typed != null;
  const chosen = Math.min(at, matches.length - 1);
  const shell = text.startsWith("!");

  useEffect(() => {
    if (listed) onCommands();
  }, [listed]);

  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text]);

  // Kept outside the component too, so it survives switching threads, even while a picture is still loading.
  const change = (patch: Partial<Message>) => {
    const next = { ...(unsent.get(id) ?? { text: "" }), ...patch };
    if (next.text || next.files?.length) unsent.set(id, next);
    else unsent.delete(id);
    setMessage(next);
  };

  const attach = async (all: Promise<Attachment>[]) => {
    if (!all.length) return;
    setError("");
    setAdding((n) => n + 1);
    const done = await Promise.allSettled(all);
    setAdding((n) => n - 1);
    const added = done.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
    if (added.length < done.length) setError("Some files couldn't be attached.");
    change({ files: [...(unsent.get(id)?.files ?? []), ...added] });
    input.current?.focus();
  };
  const detach = (file: Attachment) => {
    change({ files: files.filter((x) => x !== file) });
    native.removeUploads([file.path]);
  };

  useEffect(() => {
    const listening = native.onDrop((over) => setDragging(over && active.current), (paths) => active.current && attach(paths.map(attachPath)));
    return () => void listening.then((stop) => stop());
  }, [id]);

  const submit = async (now = text) => {
    const message = now.trim();
    if ((!message && !files.length) || busy || adding || message === "!") return;
    const [, name, rest] = /^\/(\S+)\s*([\s\S]*)$/.exec(message) ?? [];
    const own = name && commands().find((c) => c.run && c.name === name);
    if (own) {
      change({ text: "" });
      setBusy(true);
      try {
        await own.run!(rest, files);
        if (own.sends && rest.trim()) change({ files: [] });
      } catch {
        // Its caller shows what went wrong.
        change({ text: message });
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      await onSend(message, shell ? [] : files);
      change({ text: "", files: shell ? files : [] });
    } catch {
      // The caller shows what went wrong; the message stays put so it can be sent again.
    } finally {
      setBusy(false);
    }
  };

  const choose = (c: AppCommand, run: boolean) => {
    // Only commands that need something after them wait for it.
    const needsMore = c.args?.startsWith("<") && !c.args.includes("optional");
    if (run && !needsMore) return submit(`/${c.name}`);
    change({ text: `/${c.name} ` });
    input.current?.focus();
  };

  const empty = !text.trim() && !files.length;
  const showStop = onStop && empty;
  return (
    <div data-composer className="relative rounded-2xl bg-raised shadow-lift ring-1 ring-line transition-shadow focus-within:ring-ink/40">
      {listed && <CommandList commands={matches} at={chosen} typed={typed} below={large} onPoint={setAt} onChoose={(c) => choose(c, true)} />}
      {(files.length > 0 || adding > 0) && (
        <ul aria-label="Attached files" className="flex flex-wrap gap-2 px-4 pt-4">
          {files.map((file) => <li key={file.path}><FileChip file={file} onRemove={() => detach(file)} /></li>)}
          {adding > 0 && <li role="status" className="self-center text-sm text-soft">Adding</li>}
        </ul>
      )}
      <textarea
        ref={input}
        rows={1}
        autoFocus={autoFocus}
        value={text}
        aria-label={placeholder}
        placeholder={placeholder}
        aria-expanded={listed}
        aria-controls={listed ? "commands" : undefined}
        aria-activedescendant={listed && matches[chosen] ? `command-${matches[chosen].name}` : undefined}
        spellCheck={!shell}
        onChange={(e) => (change({ text: e.target.value }), setAt(0), setClosed(false))}
        onPaste={(e) => {
          // Office copies text along with a picture of it; the text is what's wanted then.
          const pasted = [...e.clipboardData.files];
          if (!pasted.length || e.clipboardData.getData("text/plain")) return;
          e.preventDefault();
          attach(pasted.map(attachFile));
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const enter = e.key === "Enter" && !e.shiftKey;
          if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) setAt((chosen + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
          else if (matches.length && (enter || e.key === "Tab")) choose(matches[chosen], enter);
          else if (sends(e)) submit();
          else if (listed && e.key === "Escape") setClosed(true);
          else if (e.key === "Escape" && onStop) onStop();
          else return;
          e.preventDefault();
        }}
        className={`block w-full resize-none bg-transparent px-5 pt-4 pb-2 leading-relaxed select-text ${shell ? "font-mono" : ""} ${large ? `min-h-24 ${shell ? "text-[15px]" : "text-[17px]"}` : `min-h-14 ${shell ? "text-sm" : ""}`}`}
      />
      {(shell || error) && <p role="status" className={`px-5 pb-2 text-[13px] ${error ? "text-cut" : "text-soft"}`}>{error || "Runs in this project's folder. The agent sees the result with your next message."}</p>}
      <div className="flex items-center gap-0.5 px-3 pb-3">
        <IconButton label="Attach files" onClick={async () => attach((await native.pickFiles()).map(attachPath))}><Paperclip size={17} /></IconButton>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">{controls}</div>
        <button
          type="button"
          aria-label={showStop ? "Stop the agent" : shell ? "Run" : "Send"}
          title={showStop ? "Stop the agent (Esc)" : `${shell ? "Run" : "Send"} (${sendKeys})`}
          disabled={!showStop && (empty || busy || adding > 0)}
          onClick={showStop ? onStop : () => submit()}
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink text-ground transition hover:opacity-85 active:scale-94 disabled:bg-ink/12 disabled:text-soft disabled:opacity-100"
        >
          {showStop ? <Stop size={15} weight="fill" /> : <ArrowUp size={18} weight="bold" />}
        </button>
      </div>
      {dragging && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl bg-raised text-sm font-medium ring-2 ring-ink ring-inset">Drop to attach</div>}
    </div>
  );
}

function CommandList({ commands, at, typed, below, onPoint, onChoose }: { commands: AppCommand[]; at: number; typed: string; below?: boolean; onPoint: (i: number) => void; onChoose: (c: AppCommand) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at, typed]);
  return (
    <ul ref={list} id="commands" role="listbox" aria-label="Commands" className={`absolute inset-x-0 z-30 max-h-[min(320px,38vh)] overflow-y-auto rounded-xl bg-raised p-1.5 shadow-lift ring-1 ring-line ${below ? "top-full mt-2" : "bottom-full mb-2"}`}>
      {commands.map((c, i) => (
        <li
          key={c.name}
          id={`command-${c.name}`}
          role="option"
          aria-selected={i === at}
          onPointerMove={() => i !== at && onPoint(i)}
          onPointerDown={(e) => (e.preventDefault(), onChoose(c))}
          className="flex h-9 items-center gap-4 rounded-lg px-3 text-sm aria-selected:bg-ink/8"
        >
          <span className="w-44 shrink-0 truncate font-medium">/{c.name}</span>
          <span className="min-w-0 truncate text-soft">{c.hint}</span>
        </li>
      ))}
      {!commands.length && <li className="px-3 py-2 text-sm text-soft">{typed ? `No command matches "/${typed}".` : "This agent has no commands."}</li>}
    </ul>
  );
}

const Caret = () => <CaretDown size={11} className="shrink-0" />;

export function ProjectPicker({ value, onPick, onAdd }: { value: string | null; onPick: (id: string) => void; onAdd: () => void }) {
  const projects = useStore((s) => s.projects);
  const current = projects.find((p) => p.id === value);
  return (
    <Popover label="Folder" up={false} width={300} trigger={<><FolderSimple size={16} className="shrink-0" /><span className="truncate">{current?.name ?? (value === "" ? "No folder" : "Choose a folder")}</span><Caret /></>}>
      {(close) => (
        <>
          {projects.map((p) => (
            <Option key={p.id} checked={p.id === value} hint={<span className="block truncate">{p.path}</span>} onSelect={() => (onPick(p.id), close())}>{p.name}</Option>
          ))}
          <div className={projects.length ? "mt-1.5 border-t border-line pt-1.5" : ""}>
            <Option checked={value === ""} hint="Just a chat. Files it makes go in a place of its own." onSelect={() => (onPick(""), close())}>No folder</Option>
            <Option onSelect={() => (close(), onAdd())}>{projects.length ? "Add another folder" : "Choose a folder"}</Option>
          </div>
        </>
      )}
    </Popover>
  );
}

export function ModePicker({ value, onPick, agents, up = true }: { value: Mode; onPick: (m: Mode) => void; agents: Agent[]; up?: boolean }) {
  const codex = agents.some((a) => a.driver === "codex");
  const plain = agents.some((a) => a.driver === "text");
  return (
    <Popover label="Permissions" up={up} width={290} trigger={<><ShieldCheck size={16} className="shrink-0" /><span className="truncate">{MODES.find((m) => m.id === value)!.name}</span><Caret /></>}>
      {(close) => (
        <>
          {MODES.map((m) => <Option key={m.id} checked={m.id === value} hint={m.hint} onSelect={() => (onPick(m.id), close())}>{m.name}</Option>)}
          {(codex || plain) && (
            <p className="mx-2.5 mt-1.5 border-t border-line pt-2 pb-1 text-[13px] leading-snug text-soft">
              {codex && "Codex can't stop to ask here, so Ask first makes it read-only. "}
              {plain && "Agents that only print text use their own permission settings."}
            </p>
          )}
        </>
      )}
    </Popover>
  );
}

export function Toggle({ on, onChange, icon, children, hint }: { on: boolean; onChange: (on: boolean) => void; icon: "plan" | "branch"; children: ReactNode; hint: string }) {
  const Icon = icon === "plan" ? ListChecks : GitBranch;
  return (
    <button
      type="button"
      aria-pressed={on}
      title={hint}
      onClick={() => onChange(!on)}
      className="flex h-8 items-center gap-1.5 rounded-md px-2 text-sm whitespace-nowrap text-soft transition-colors hover:bg-ink/8 hover:text-ink aria-pressed:bg-ink aria-pressed:text-ground"
    >
      <Icon size={16} /> {children}
    </button>
  );
}

export function AgentPicker({ agentId, model, onPick }: { agentId: string; model: string; onPick: (agentId: string, model: string) => void }) {
  const { agents, found, catalogs, keys } = usePick("agents", "found", "catalogs", "keys");
  const current = agents.find((a) => a.id === agentId);
  const [seen, setSeen] = useState(agentId);
  const showing = agents.find((a) => a.id === seen) ?? current ?? agents[0];
  const name = model && modelsOf(current, catalogs).find((m) => m.id === model)?.name;
  return (
    <Popover
      label="Agent and model"
      width={320}
      onOpen={() => setSeen(agentId)}
      trigger={<><Dot color={current?.color ?? "var(--line)"} /><span className="truncate">{current?.name ?? "Pick an agent"}{name && <span className="ml-1.5 text-ink">{name}</span>}</span><Caret /></>}
    >
      {(close) => (
        <>
          <div role="group" aria-label="Agent" className="mb-1.5 flex flex-wrap gap-0.5 border-b border-line pb-1.5">
            {agents.map((a) => {
              const missing = problemWith(a, { found, keys });
              return (
                <button key={a.id} type="button" disabled={!!missing} title={missing || undefined} aria-pressed={a.id === showing.id} onClick={() => setSeen(a.id)} className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-soft hover:text-ink disabled:pointer-events-none disabled:opacity-45 aria-pressed:bg-ink/10 aria-pressed:text-ink">
                  <Dot color={a.color} /> {a.name}
                </button>
              );
            })}
          </div>
          <ModelList key={showing.id} agent={showing} value={showing.id === agentId ? model : "-"} onPick={(m) => (onPick(showing.id, m), close())} />
          <div className="mt-1.5 border-t border-line pt-1.5"><Option onSelect={() => go({ page: "agents" })}>Manage agents</Option></div>
        </>
      )}
    </Popover>
  );
}
