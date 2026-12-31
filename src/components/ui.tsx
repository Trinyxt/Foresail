import { winOf } from "../lib/frames";
import { Check, Copy } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useStore } from "../lib/store";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

export function IconButton({ label, className = "", ...rest }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid size-8 shrink-0 place-items-center rounded-md text-soft transition-colors hover:bg-ink/8 hover:text-ink active:bg-ink/14 aria-pressed:bg-ink/10 aria-pressed:text-ink ${className}`}
      {...rest}
    />
  );
}

/** Whether a key press sends the message, going by the setting. */
export const sends = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => e.key === "Enter" && !e.shiftKey && (e.ctrlKey || e.metaKey || useStore.getState().settings.sendWith === "enter");

export function CopyButton({ label, text, className = "" }: { label: string; text: () => string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" aria-label={copied ? "Copied" : label} title={copied ? "Copied" : label} onClick={(e) => winOf(e.currentTarget).navigator.clipboard.writeText(text()).then(() => setCopied(true))} className={`grid size-7 shrink-0 place-items-center rounded-md text-soft transition hover:bg-ink/8 hover:text-ink ${className}`}>
      {copied ? <Check size={15} weight="bold" /> : <Copy size={15} />}
    </button>
  );
}

export function Button({ solid, className = "", ...rest }: { solid?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = solid ? "bg-accent text-on-accent hover:opacity-85" : "text-ink ring-1 ring-line ring-inset hover:bg-ink/6";
  return <button type="button" className={`h-9 rounded-lg px-3.5 text-sm font-medium transition active:translate-y-px disabled:pointer-events-none disabled:opacity-40 ${look} ${className}`} {...rest} />;
}

/** For what can't be brought back: the first press asks, and the second does it. */
export function SureButton({ label, sure, onSure, disabled }: { label: string; /** What the second press says it does. */ sure: string; onSure: () => void; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (!asking || disabled) return <Button disabled={disabled} onClick={() => setAsking(true)}>{label}</Button>;
  return (
    <span className="flex shrink-0 gap-2" onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), setAsking(false))}>
      <Button autoFocus onClick={() => setAsking(false)}>Keep</Button>
      <Button solid onClick={() => (setAsking(false), onSure())}>{sure}</Button>
    </span>
  );
}

export function Dot({ color, className = "" }: { color: string; className?: string }) {
  return <span aria-hidden className={`inline-block h-2.5 w-1.5 shrink-0 rounded-[2px] ${className}`} style={{ background: color }} />;
}

export const WorkingText = ({ children = "Working" }: { children?: string }) => <span className="working">{children}</span>;

/** A button that opens a small panel next to it. */
export function Popover({ label, trigger, children, up: usual = true, align = "left", width = 240, onOpen, wide }: {
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  up?: boolean;
  align?: "left" | "right";
  width?: number;
  onOpen?: () => void;
  /** The button fills the space it's in. */
  wide?: boolean | "tall";
}) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const [{ up, most }, setPlace] = useState({ up: usual, most: 0 });
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const w = winOf(root.current);
    const items = () => [...(root.current?.querySelectorAll<HTMLElement>("[data-option]") ?? [])];
    (root.current?.querySelector<HTMLElement>("[data-focus]") ?? root.current?.querySelector<HTMLElement>("[data-option][aria-checked=true]") ?? items()[0])?.focus();
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = items();
      const at = all.indexOf(w.document.activeElement as HTMLElement);
      all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    };
    w.addEventListener("pointerdown", outside);
    w.addEventListener("keydown", keys);
    // It was measured for the window as it was.
    const resized = () => setOpen(false);
    w.addEventListener("resize", resized);
    return () => {
      w.removeEventListener("resize", resized);
      w.removeEventListener("pointerdown", outside);
      w.removeEventListener("keydown", keys);
    };
  }, [open]);

  return (
    <div ref={root} className="relative max-w-full min-w-0">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          // Moved sideways when it would run past the edge of the window, or of the chats in split view.
          const { innerWidth, innerHeight } = winOf(root.current);
          const box = root.current!.getBoundingClientRect();
          const edge = root.current!.closest("[data-panes]")?.getBoundingClientRect() ?? { left: 0, right: innerWidth };
          // Never taller than the space there is. With hardly any, it opens the other way.
          const above = box.top - 16;
          const below = innerHeight - box.bottom - 16;
          const room = usual ? above : below;
          const other = usual ? below : above;
          const flip = room < 240 && other > room;
          setPlace({ up: usual !== flip, most: Math.min(innerHeight * 0.6, flip ? other : room) });
          setShift(align === "right" ? Math.max(0, edge.left + 8 - (box.right - width)) : Math.max(0, box.left + width + 8 - edge.right));
          setOpen(!open);
        }}
        className={`${wide === "tall" ? "w-full px-3 py-2" : wide ? "h-10 w-full px-3" : "h-8 px-2"} flex max-w-full items-center gap-2 rounded-md text-sm whitespace-nowrap text-soft transition-colors hover:bg-ink/8 hover:text-ink aria-expanded:bg-ink/8 aria-expanded:text-ink`}
      >
        {trigger}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label={label}
            initial={{ opacity: 0, scale: 0.96, y: up ? 4 : -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ type: "spring", stiffness: 600, damping: 38 }}
            style={{ width, maxHeight: most, [align === "right" ? "marginRight" : "marginLeft"]: -shift, transformOrigin: `${up ? "bottom" : "top"} ${align}` }}
            className={`absolute z-40 overflow-y-auto rounded-xl bg-raised p-1.5 shadow-lift ring-1 ring-line ${up ? "bottom-full mb-2" : "top-full mt-2"} ${align === "right" ? "right-0" : "left-0"}`}
          >
            {children(close)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Option({ checked, onSelect, children, hint, disabled }: { checked?: boolean; onSelect: () => void; children: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      data-option
      role="menuitemradio"
      aria-checked={!!checked}
      disabled={disabled}
      onClick={onSelect}
      className="block w-full rounded-lg px-2.5 py-1.5 text-left text-sm outline-none hover:bg-ink/6 focus:bg-ink/6 disabled:opacity-45 aria-checked:bg-ink/10"
    >
      <span className="flex items-center gap-2 font-medium">{children}</span>
      {hint && <span className="mt-0.5 block text-[13px] leading-snug text-soft">{hint}</span>}
    </button>
  );
}

export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={on} onClick={() => onChange(!on)} className="group flex h-6 w-10 items-center rounded-full bg-soft/50 p-0.5 transition-colors aria-checked:bg-accent">
      <span className="size-5 rounded-full bg-raised transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-on-accent" />
    </button>
  );
}

export function ago(time: number) {
  const m = Math.floor((Date.now() - time) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}
export const when = (at: number) => new Date(at).toLocaleString(undefined, at - Date.now() < 20 * 3_600_000 ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
/** For in a sentence. */
export const atWhen = (at: number) => `${at - Date.now() < 20 * 3_600_000 ? "at" : "on"} ${when(at)}`;
export const duration = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
