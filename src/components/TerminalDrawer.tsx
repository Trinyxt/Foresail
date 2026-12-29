import { winOf } from "../lib/frames";
import { docOf } from "../lib/windows";
import { Trash, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { placeName } from "../lib/places";
import { toggleTerminal, useStore } from "../lib/store";
import { endTerminal, fitTerminal, showTerminal } from "../lib/terminals";
import type { Head } from "../lib/types";
import { IconButton } from "./ui";

const MIN = 140;

export function TerminalDrawer({ thread }: { thread: Head }) {
  const host = useRef<HTMLDivElement>(null);
  const saved = useStore((s) => s.terminalHeight);
  const [dragging, setDragging] = useState(false);
  // Always leaves room for the conversation, however small the window gets.
  const [room, setRoom] = useState(docOf(thread.id).defaultView!.innerHeight - 330);
  const max = Math.max(MIN, room);
  const height = Math.min(Math.max(saved, MIN), max);
  const resize = (h: number) => useStore.setState({ terminalHeight: Math.round(Math.min(Math.max(h, MIN), max)) });

  useEffect(() => {
    const el = host.current!;
    const w = winOf(el);
    showTerminal(thread.id, thread.cwd, el);
    let timer = 0;
    const watch = new w.ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => fitTerminal(thread.id), 60);
    });
    const measure = () => setRoom(w.innerHeight - 330);
    watch.observe(el);
    w.addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      clearTimeout(timer);
      w.removeEventListener("resize", measure);
    };
  }, [thread.id, thread.cwd]);

  return (
    <motion.section
      aria-label="Terminal"
      className="shrink-0 overflow-hidden"
      initial={{ height: 0 }}
      animate={{ height }}
      exit={{ height: 0 }}
      transition={dragging ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 42 }}
    >
      <div className="relative px-3 pb-3" style={{ height }}>
        <div
          role="separator"
          aria-label="Terminal height"
          aria-orientation="horizontal"
          aria-valuenow={height}
          aria-valuemin={MIN}
          aria-valuemax={max}
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
          }}
          onPointerMove={(e) => dragging && resize(winOf(e.currentTarget).innerHeight - e.clientY)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            resize(height + (e.key === "ArrowUp" ? 24 : -24));
          }}
          className="absolute inset-x-6 top-0 z-10 h-2 cursor-ns-resize rounded-full transition-colors hover:bg-ink/20 active:bg-ink/30"
        />
        <div className="flex h-full flex-col overflow-hidden rounded-2xl bg-raised ring-1 ring-line ring-inset">
          <div className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-5">
            <h2 className="text-sm font-semibold">Terminal</h2>
            <span className="ml-2 min-w-0 flex-1 truncate text-[13px] text-soft" title={placeName(thread.cwd)}>{placeName(thread.cwd)}</span>
            <IconButton label="End terminal" onClick={() => (endTerminal(thread.id), toggleTerminal(thread.id))}><Trash size={16} /></IconButton>
            <IconButton label="Hide terminal (Ctrl+J)" onClick={() => toggleTerminal(thread.id)}><X size={16} /></IconButton>
          </div>
          <div ref={host} className="terminal mr-1.5 mb-2 min-h-0 flex-1 pl-5" />
        </div>
      </div>
    </motion.section>
  );
}
