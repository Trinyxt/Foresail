import { winOf } from "../lib/frames";
import { CaretDown, Check, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

export interface Choice<T> {
  value: T;
  name: string;
  /** Choices next to each other with the same group share a heading. */
  group?: string;
}

/** Longer lists than this can be searched. */
const LONG = 12;

/** Picks one of a list. The list sits above everything else, so panels and dialogs never cut it off. */
export function Select<T extends string | number>({ label, value, choices, onPick, className = "" }: { label: string; value: T; choices: Choice<T>[]; onPick: (value: T) => void; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const typed = useRef({ text: "", time: 0 });
  const search = choices.length > LONG;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = choices.filter((c) => words.every((w) => `${c.name} ${c.group ?? ""} ${c.value}`.toLowerCase().includes(w)));
  const now = shown.findIndex((c) => c.value === value);

  const show = () => (setQuery(""), setAt(Math.max(choices.findIndex((c) => c.value === value), 0)), setOpen(true));
  const close = () => {
    setOpen(false);
    if (search) button.current?.focus();
  };
  const pick = (i: number) => {
    if (!shown[i]) return;
    close();
    if (i !== now) onPick(shown[i].value);
  };

  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    const { innerWidth, innerHeight } = winOf(el);
    el.showPopover();
    const box = button.current!.getBoundingClientRect();
    const below = innerHeight - box.bottom - 16;
    const above = box.top - 16;
    const up = below < Math.min(el.scrollHeight, 320) && above > below;
    const width = Math.max(box.width, el.offsetWidth);
    Object.assign(el.style, {
      // Kept as wide as it started, so it doesn't jump around while searching.
      width: `${width}px`,
      maxHeight: `${Math.min(320, up ? above : below)}px`,
      left: `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`,
      top: up ? "auto" : `${box.bottom + 4}px`,
      bottom: up ? `${innerHeight - box.top + 4}px` : "auto",
    });
    input.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-at="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, at]);

  useEffect(() => {
    if (!open) return;
    const w = winOf(button.current);
    const away = (e: Event) => {
      const target = e.target as Node;
      if (!list.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const resized = () => setOpen(false);
    w.addEventListener("pointerdown", away, true);
    w.addEventListener("scroll", away, true);
    w.addEventListener("resize", resized);
    return () => {
      w.removeEventListener("pointerdown", away, true);
      w.removeEventListener("scroll", away, true);
      w.removeEventListener("resize", resized);
    };
  }, [open]);

  const find = (key: string) => {
    const t = typed.current;
    t.text = (Date.now() - t.time > 700 ? "" : t.text) + key.toLowerCase();
    t.time = Date.now();
    const i = shown.findIndex((c) => c.name.toLowerCase().startsWith(t.text));
    if (i >= 0) setAt(i);
  };

  const keys = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const typing = e.target === input.current;
    if (!open) {
      if (!step) return;
      show();
    } else if (step) setAt((at + step + shown.length) % Math.max(shown.length, 1));
    else if (e.key === "Home" && !typing) setAt(0);
    else if (e.key === "End" && !typing) setAt(shown.length - 1);
    else if (e.key === "Enter" || (e.key === " " && !typing && Date.now() - typed.current.time > 700)) pick(at);
    else if (e.key === "Escape") close();
    else if (e.key.length === 1 && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) find(e.key);
    else return;
    // The panel or dialog around it has keys of its own.
    e.preventDefault();
    e.stopPropagation();
  };
  const left = (e: { relatedTarget: EventTarget | null }) => {
    if (!list.current?.contains(e.relatedTarget as Node) && e.relatedTarget !== button.current) setOpen(false);
  };

  return (
    <div className={`relative min-w-0 ${className}`}>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${at}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onBlur={left}
        onKeyDown={keys}
        className="flex h-8 w-full items-center gap-2 rounded-lg bg-sunk pr-2 pl-3 text-left text-sm font-medium transition-colors hover:bg-ink/14 aria-expanded:bg-ink/14"
      >
        <span className="min-w-0 flex-1 truncate">{choices.find((c) => c.value === value)?.name ?? String(value)}</span>
        <CaretDown size={11} className={`shrink-0 text-soft transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div ref={list} popover="manual" onPointerDown={(e) => e.target !== input.current && e.preventDefault()} className="fixed m-0 flex-col overflow-hidden rounded-xl bg-raised text-ink shadow-lift ring-1 ring-line [inset:auto] open:flex">
          {search && (
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3.5">
              <MagnifyingGlass size={14} className="shrink-0 text-soft" />
              <input
                ref={input}
                role="combobox"
                aria-label={`Search: ${label}`}
                aria-expanded
                aria-controls={id}
                aria-activedescendant={`${id}-${at}`}
                placeholder="Search"
                value={query}
                onChange={(e) => (setQuery(e.target.value), setAt(0))}
                onBlur={left}
                onKeyDown={(e) => !e.nativeEvent.isComposing && keys(e)}
                className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-soft"
              />
            </div>
          )}
          <div id={id} role="listbox" aria-label={label} className="min-h-0 overflow-y-auto p-1.5">
          {!shown.length && <p className="px-2.5 py-1.5 text-sm text-soft">Nothing matches "{query.trim()}".</p>}
          {shown.map((c, i) => (
            <div key={c.value} role="presentation">
              {c.group && c.group !== shown[i - 1]?.group && <p className={`px-2.5 pb-1 text-[13px] text-soft ${i ? "mt-1.5 border-t border-line pt-2" : "pt-1"}`}>{c.group}</p>}
              <div
                id={`${id}-${i}`}
                data-at={i}
                role="option"
                aria-selected={i === now}
                onPointerMove={() => i !== at && setAt(i)}
                onClick={() => pick(i)}
                className={`flex h-8 cursor-default items-center gap-3 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap ${i === at ? "bg-ink/10" : ""}`}
              >
                <span className="flex-1">{c.name}</span>
                <Check size={14} weight="bold" className={i === now ? "" : "invisible"} />
              </div>
            </div>
          ))}
          </div>
        </div>
      )}
    </div>
  );
}
