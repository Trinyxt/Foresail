import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { panesOf, useHead, useHeads, useStore, usePick } from "../lib/store";

const R = 14;
/** How rows and wires slide to a new place. */
export const SLIDE = { duration: 0.25, ease: [0.2, 0.8, 0.2, 1] } as const;

/** One wire for each open chat. In split view they run side by side along the top. */
export function LeadWire() {
  const view = useStore((s) => s.view);
  const threads = useHeads();
  if (view.page !== "thread") return null;
  const ids = panesOf(view.id, threads).map((t) => t.id);
  // Farther chats get the upper lanes, so a wire turning down doesn't cut across the others.
  return ids.map((id, k) => <Wire key={k} id={id} lane={ids.length - 1 - k} entry={ids.length > 1 ? 58 + (ids.length - 1 - k) * 6 : 66} layout={ids.join()} />);
}

/** Where a row belongs, even while it's still sliding there. */
function rowY(row: HTMLElement, list: HTMLElement) {
  let top = row.offsetHeight / 2;
  for (let el: HTMLElement | null = row; el && el !== list; el = el.offsetParent as HTMLElement | null) top += el.offsetTop + Number(el.dataset.y ?? 0);
  return list.getBoundingClientRect().top + top - list.scrollTop;
}

/** Carries the open thread's wire out of the sidebar, down the conversation and into the message box. */
function Wire({ id, lane, entry: ENTRY, layout }: { id: string; lane: number; entry: number; layout: string }) {
  const { agents, sidebar, sidebarOrder } = usePick("agents", "sidebar", "sidebarOrder");
  const thread = useHead(id);
  const color = agents.find((a) => a.id === thread?.agentId)?.color ?? "var(--line)";
  const [wired, setWired] = useState(false);
  const from = useMotionValue(0);
  const y = useMotionValue(0);
  const spine = useMotionValue(0);
  const end = useMotionValue(0);
  const shown = useRef<string | null>(null);

  const d = useTransform([from, y, spine, end], ([f, row, x, bottom]: number[]) => {
    if (!wired) return `M${x} ${ENTRY - 14} V${bottom}`;
    const g = f + 22 + lane * 6;
    const r = Math.min(R, Math.abs(row - ENTRY) / 2);
    return `M${f} ${row} H${g - r} Q${g} ${row} ${g} ${row - r} V${ENTRY + r} Q${g} ${ENTRY} ${g + r} ${ENTRY} H${x - R} Q${x} ${ENTRY} ${x} ${ENTRY + R} V${bottom}`;
  });

  useLayoutEffect(() => {
    if (!thread) {
      shown.current = null;
      return;
    }
    const measure = (moved = false) => {
      const composer = document.querySelector(`[data-pane="${id}"] [data-composer]`)?.getBoundingClientRect();
      if (!composer) return;
      const list = document.querySelector("[data-threads]");
      const at = document.querySelector<HTMLElement>(`[data-row="${thread.id}"]`) ?? document.querySelector<HTMLElement>(`[data-folder="${thread.folder}"]`);
      const row = at?.getBoundingClientRect();
      const box = list?.getBoundingClientRect();
      setWired(!!row && sidebar);
      spine.set(composer.left + 20);
      end.set(composer.top);
      if (!row || !box) return;
      from.set(row.right);
      const target = Math.min(Math.max(rowY(at!, list as HTMLElement), box.top + 12), box.bottom - 12);
      if (shown.current && moved && y.get() !== target) animate(y, target, SLIDE);
      else if (!y.isAnimating()) y.set(target);
      shown.current = thread.id;
    };
    measure(true);
    const again = () => measure();
    const list = document.querySelector("[data-threads]");
    const watch = new ResizeObserver(again);
    document.querySelectorAll("[data-composer], [data-scroller], [data-threads], main").forEach((el) => watch.observe(el));
    const panes = document.querySelector("[data-panes]");
    list?.addEventListener("scroll", again, { passive: true });
    panes?.addEventListener("scroll", again, { passive: true });
    return () => {
      watch.disconnect();
      list?.removeEventListener("scroll", again);
      panes?.removeEventListener("scroll", again);
    };
  }, [thread?.id, thread?.settled, sidebarOrder, sidebar, layout, ENTRY]);

  if (!thread) return null;
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 z-10 h-full w-full">
      <motion.path d={d} className="wire" stroke={color} />
      {thread.status === "working" && <motion.path d={d} className="pulse" />}
      <motion.rect x={-6} y={-9} width={12} height={12} rx={3} fill="var(--ink)" style={{ x: spine, y: end }} />
    </svg>
  );
}
