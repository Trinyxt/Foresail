import { ArrowUp, Paperclip, Stop, X } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Slash } from "../lib/wire";
import { look, sendFile } from "./link";
import { Problem, said, useCan } from "./parts";

interface Added { id: number; name: string; key?: string }

/** Where messages are typed. What was typed stays when sending fails. */
export function Box({ placeholder, send, blocked, focus, stop, chat, attach = true }: { placeholder: string; send: (text: string, files: string[]) => Promise<unknown>; blocked?: boolean; focus?: boolean; stop?: () => void; /** Offers this chat's commands. */ chat?: string; attach?: boolean }) {
  const can = useCan();
  const [text, setText] = useState("");
  const [added, setAdded] = useState<Added[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [commands, setCommands] = useState<Slash[]>();
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const next = useRef(0);
  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  const typing = can && chat && /^\/\S*$/.test(text);
  useEffect(() => {
    if (!typing || commands) return;
    let here = true;
    look<Slash[]>({ t: "commands", id: chat }).then((all) => here && setCommands(all), () => {});
    return () => void (here = false);
  }, [typing, chat, commands]);
  const word = text.slice(1).toLowerCase();
  const found = typing ? (commands ?? []).filter((c) => c.name.toLowerCase().includes(word)).sort((a, b) => +b.name.startsWith(word) - +a.name.startsWith(word)).slice(0, 30) : [];

  const add = async (files: File[]) => {
    setError("");
    for (const file of files) {
      const id = next.current++;
      setAdded((all) => [...all, { id, name: file.name }]);
      try {
        const key = await sendFile(file);
        setAdded((all) => all.map((a) => (a.id === id ? { ...a, key } : a)));
      } catch (e) {
        setAdded((all) => all.filter((a) => a.id !== id));
        setError(said(e));
      }
    }
  };
  const adding = added.some((a) => !a.key);
  const empty = !text.trim() && !added.length;
  const submit = async () => {
    if (busy || blocked || adding || empty) return;
    setBusy(true);
    await send(text.trim(), added.flatMap((a) => a.key ?? [])).then(() => (setText(""), setAdded([])), () => {});
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => (e.preventDefault(), submit())} className="shrink-0 px-3 pt-2">
      {found.length > 0 && (
        <ul aria-label="Commands" className="mb-2 max-h-60 overflow-y-auto overscroll-contain rounded-xl bg-raised p-1.5 shadow-lift ring-1 ring-line">
          {found.map((c) => (
            <li key={c.name}>
              <button type="button" onClick={() => (setText(`/${c.name} `), input.current?.focus())} className="block min-h-11 w-full rounded-lg px-3 py-1.5 text-left active:bg-ink/8">
                <span className="font-medium">/{c.name}</span>{c.args && <span className="text-sm text-soft"> {c.args}</span>}
                {c.hint && <span className="line-clamp-1 text-sm text-soft">{c.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <div className="px-2 pb-2"><Problem>{error}</Problem></div>}
      <div className="rounded-2xl bg-raised p-1.5 shadow-lift ring-1 ring-line focus-within:ring-ink/40">
        {added.length > 0 && (
          <ul aria-label="Files to send" className="flex flex-wrap gap-1.5 p-1">
            {added.map((a) => (
              <li key={a.id} className="flex h-10 max-w-full items-center rounded-lg pl-3 text-sm ring-1 ring-line ring-inset">
                <span className={`min-w-0 truncate ${a.key ? "" : "animate-pulse text-soft"}`}>{a.key ? a.name : `Sending ${a.name}`}</span>
                <button type="button" aria-label={`Remove ${a.name}`} onClick={() => setAdded((all) => all.filter((x) => x.id !== a.id))} className="grid size-10 shrink-0 place-items-center"><X size={13} weight="bold" /></button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-1">
          {can && attach ? (
            <>
              <input ref={picker} type="file" multiple hidden onChange={(e) => (void add([...(e.target.files ?? [])]), (e.target.value = ""))} />
              <button type="button" aria-label="Add photos or files" onClick={() => picker.current!.click()} className="grid size-11 shrink-0 place-items-center rounded-xl text-soft active:bg-ink/8"><Paperclip size={20} /></button>
            </>
          ) : <span className="w-2" />}
          <textarea ref={input} autoFocus={focus} aria-label={placeholder} placeholder={placeholder} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} className="min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 leading-normal select-text disabled:opacity-60" />
          {stop && <button type="button" aria-label="Stop the agent" onClick={stop} className="grid size-11 shrink-0 place-items-center rounded-xl ring-1 ring-line ring-inset active:bg-ink/8"><Stop size={16} weight="fill" /></button>}
          {(!stop || !empty) && <button type="submit" aria-label="Send" disabled={busy || blocked || adding || empty} className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink text-ground transition-opacity disabled:opacity-30"><ArrowUp size={18} weight="bold" /></button>}
        </div>
      </div>
    </form>
  );
}
