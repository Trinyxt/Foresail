/** Pieces every page here is made of. */
import { ArrowLeft, CaretRight, X } from "@phosphor-icons/react";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { create } from "zustand";
import { CodeBlock } from "../components/CodeBlock";
import { asTyped } from "../lib/typed";
import { ask, openChat, usePhone } from "./link";

/* ---- Where you are ---- */

export type Place = { at: "list" | "new" | "find" | "archived" | "usage" } | { at: "chat" | "changes" | "side" | "helpers"; id: string } | { at: "helper"; id: string; item: string };
export const usePlace = create<{ place: Place }>(() => ({ place: { at: "list" } }));
const show = (place: Place) => {
  // Its changes, side chat and subagents are still about the same chat, so that stays open.
  const id = "id" in place ? place.id : null;
  if (id === null || usePhone.getState().chat?.id !== id) openChat(id);
  usePlace.setState({ place });
};
export function go(to: Place, instead = false) {
  history[instead ? "replaceState" : "pushState"](to, "");
  show(to);
}
/** The phone's own back button and gesture work too. */
export function watchBack() {
  history.replaceState({ at: "list" }, "");
  const back = (e: PopStateEvent) => show(e.state ?? { at: "list" });
  addEventListener("popstate", back);
  return () => removeEventListener("popstate", back);
}

/* ---- Words ---- */

export const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const ago = (time: number) => {
  const m = Math.floor((Date.now() - time) / 60_000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
};
export const took = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
export const when = (at: number) => new Date(at).toLocaleString(undefined, at - Date.now() < 20 * 3_600_000 ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
export const count = (n: number) => (n < 1000 ? String(n) : n < 999_500 ? `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k` : `${(n / 1_000_000).toFixed(1)}M`);
export const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export const useColor = (agentId: string) => usePhone((s) => s.list?.agents.find((a) => a.id === agentId)?.color ?? "var(--soft)");
/** Whether Foresail on the PC is new enough for everything past reading and answering. */
export const useCan = () => usePhone((s) => (s.list?.can ?? 1) >= 2);

const PLUGINS = [remarkGfm];
const TYPED = [remarkGfm, asTyped];
const PARTS: Components = {
  pre: CodeBlock,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
  // A picture from elsewhere would tell its server that you're reading this.
  img: ({ alt }) => <span className="text-soft">{alt || "Picture"}</span>,
};
export const Words = memo(function Words({ text, typed }: { text: string; /** Someone typed it, so new lines stay. */ typed?: boolean }) {
  return <div className="prose-agent select-text"><Markdown remarkPlugins={typed ? TYPED : PLUGINS} components={PARTS}>{text}</Markdown></div>;
});

/* ---- Buttons and fields ---- */

const BUTTON = "h-12 flex-1 rounded-xl px-4 font-semibold transition-opacity disabled:opacity-40";
export const SOLID = `${BUTTON} bg-ink text-ground active:opacity-80`;
export const PLAIN = `${BUTTON} ring-1 ring-line ring-inset active:bg-ink/8`;
export const SMALL = "h-11 shrink-0 rounded-lg px-4 text-sm font-medium ring-1 ring-line ring-inset active:bg-ink/8 disabled:opacity-40";
const ICON = "grid size-11 shrink-0 place-items-center rounded-lg active:bg-ink/8";

export function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-label={label} onClick={onClick} className={ICON}>{children}</button>;
}

/** Asks for something, and keeps what went wrong. */
export function useAnswer() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answer = async (what: Parameters<typeof ask>[0], after?: () => void) => {
    setBusy(true);
    setError("");
    try {
      await ask(what);
      after?.();
    } catch (e) {
      setError(said(e));
    }
    setBusy(false);
  };
  return { busy, error, answer };
}

export function Problem({ children }: { children: string }) {
  return children ? <p role="alert" className="text-sm text-cut wrap-anywhere">{children}</p> : null;
}

/** The phone's own list, which has the most room and works with a thumb. */
export function Pick({ label, value, onPick, disabled, children }: { label: string; value: string; onPick: (value: string) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      <span className="relative block">
        <select value={value} disabled={disabled} onChange={(e) => onPick(e.target.value)} className="h-12 w-full appearance-none truncate rounded-lg bg-raised pr-10 pl-4 ring-1 ring-line ring-inset disabled:opacity-60">{children}</select>
        <CaretRight size={14} weight="bold" className="pointer-events-none absolute top-4 right-4 rotate-90" />
      </span>
    </label>
  );
}

export function Switch({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-12 w-full items-center gap-4 text-left">
      <span className="min-w-0 flex-1"><span className="block font-medium">{label}</span><span className="block text-sm text-soft">{hint}</span></span>
      <span aria-hidden className={`flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors ${on ? "bg-ink" : "bg-ink/20"}`}><span className={`size-5 rounded-full bg-ground transition-transform ${on ? "translate-x-5" : ""}`} /></span>
    </button>
  );
}

export function Bar({ used, color }: { used: number; color: string }) {
  return <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-ink/12"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, used)}%`, background: used >= 90 ? "var(--cut)" : color }} /></span>;
}

/* ---- Frames ---- */

export function Top({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-1 border-b border-line px-2 pt-[max(6px,env(safe-area-inset-top))] pb-1.5">
      <IconButton label="Back" onClick={() => history.back()}><ArrowLeft size={20} weight="bold" /></IconButton>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-semibold">{title}</h1>
        {hint && <p className="truncate text-[13px] leading-tight text-soft">{hint}</p>}
      </div>
      {children}
    </header>
  );
}

/** Slides up from the bottom, where a thumb reaches. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!root.current!.open) root.current!.showModal();
  }, []);
  return (
    <dialog ref={root} aria-label={title} onClose={onClose} onClick={(e) => e.target === root.current && root.current!.close()} className="sheet fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none rounded-t-2xl bg-ground text-ink">
      <div className="max-h-[85dvh] overflow-y-auto overscroll-contain px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]">
        <div className="mb-2 flex items-center">
          <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h2>
          <span className="-mr-3"><IconButton label="Close" onClick={() => root.current!.close()}><X size={18} weight="bold" /></IconButton></span>
        </div>
        {children}
      </div>
    </dialog>
  );
}
