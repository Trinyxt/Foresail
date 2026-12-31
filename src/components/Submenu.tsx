import { winOf } from "../lib/frames";
import { CaretRight } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** The one that's open. They'd cover each other, so opening another closes it. */
let shown: { menu: HTMLElement; close: () => void } | undefined;

/** A row in a menu that opens another menu beside it. */
export function Submenu({ label, icon, note, width = 240, children }: { label: string; icon?: ReactNode; note?: ReactNode; width?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  /** Opened with the keyboard, so the keyboard goes there. */
  const enter = useRef(false);

  const later = (next: boolean, wait: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), wait);
  };
  const show = (byKeyboard: boolean) => {
    clearTimeout(timer.current);
    enter.current = byKeyboard;
    if (open && byKeyboard) focusFirst();
    setOpen(true);
  };
  const options = () => [...(menu.current?.querySelectorAll<HTMLElement>("[data-option]") ?? [])];
  const focusFirst = () => (menu.current?.querySelector<HTMLElement>("[data-focus]") ?? menu.current?.querySelector<HTMLElement>("[data-option][aria-checked=true]") ?? options()[0])?.focus();
  const back = () => (setOpen(false), row.current?.focus());

  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    const w = winOf(el);
    if (!shown?.menu.contains(row.current)) shown?.close();
    const mine = (shown = { menu: el, close: () => (clearTimeout(timer.current), setOpen(false)) });
    el.showPopover();
    const place = () => {
      // Beside the menu this row is in, on whichever side has room.
      const host = (row.current!.closest("[role=menu]") ?? row.current!).getBoundingClientRect();
      const at = row.current!.getBoundingClientRect();
      const right = host.right + 4;
      const left = right + el.offsetWidth <= w.innerWidth - 8 ? right : Math.max(8, host.left - el.offsetWidth - 4);
      Object.assign(el.style, { left: `${left}px`, top: `${Math.max(8, Math.min(at.top - 6, w.innerHeight - el.offsetHeight - 8))}px` });
    };
    place();
    // Something to type in is ready for it, however it was opened.
    if (enter.current || el.querySelector("[data-focus]")) focusFirst();
    const outer = row.current!.closest("[role=menu]");
    outer?.addEventListener("scroll", place);
    w.addEventListener("resize", place);
    // What's in it can still be loading.
    const grown = new ResizeObserver(place);
    grown.observe(el);
    return () => {
      if (shown === mine) shown = undefined;
      grown.disconnect();
      outer?.removeEventListener("scroll", place);
      w.removeEventListener("resize", place);
    };
  }, [open]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div onPointerEnter={() => later(true, 90)} onPointerLeave={() => later(false, 220)}>
      <button
        ref={row}
        type="button"
        data-option
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => show(e.detail === 0)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight") return;
          e.preventDefault();
          show(true);
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium outline-none hover:bg-ink/6 focus:bg-ink/6 aria-expanded:bg-ink/10"
      >
        {icon && <span className="mr-0.5">{icon}</span>}
        <span className="flex-1">{label}</span>
        {note && <span className="min-w-0 truncate font-normal text-soft">{note}</span>}
        <CaretRight size={12} className="shrink-0 text-soft" />
      </button>
      {open && (
        <div
          ref={menu}
          popover="manual"
          role="menu"
          aria-label={label}
          style={{ width }}
          onKeyDown={(e) => {
            const all = options();
            const at = all.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (step) all[(at + step + all.length) % all.length]?.focus();
            else if (e.key === "ArrowLeft" || e.key === "Escape") back();
            else return;
            // The menu it came from has keys of its own.
            e.preventDefault();
            e.stopPropagation();
          }}
          className="fixed m-0 max-h-[min(420px,70vh)] overflow-y-auto rounded-xl bg-raised p-1.5 text-ink shadow-lift ring-1 ring-line [inset:auto]"
        >
          {children}
        </div>
      )}
    </div>
  );
}
