import { type CSSProperties, useRef, useState } from "react";
import { CHAT_FULL, CHAT_MIN, CHAT_WIDTH, setSettings, useStore } from "../lib/store";

/** Sets how wide a chat gets, for everything inside. */
export const chatWidth = (px: number) => ({ "--chat": `${px}px` }) as CSSProperties;

/** Both edges of the chat, to drag it wider or narrower. It stays in the middle, so both move together. */
export function WidthHandles() {
  const saved = useStore((s) => s.settings.chatWidth);
  const column = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const room = () => column.current!.parentElement!.clientWidth;
  // As wide as it goes stays that way when the window grows.
  const keep = (width: number) => setSettings({ chatWidth: width >= room() - 16 ? CHAT_FULL : Math.max(CHAT_MIN, Math.round(width)) });
  const drag = (x: number) => {
    const box = column.current!.getBoundingClientRect();
    keep((Math.abs(x - box.left - box.width / 2) - 9) * 2);
  };
  return (
    <div className="pointer-events-none absolute inset-x-6 inset-y-0 z-10">
      <div ref={column} className="relative mx-auto h-full max-w-(--chat)">
        {(["left", "right"] as const).map((side) => (
          <div
            key={side} role="separator" aria-orientation="vertical" aria-label={`Chat width, ${side} edge`} aria-valuemin={CHAT_MIN} aria-valuemax={CHAT_FULL} aria-valuenow={saved} tabIndex={0}
            title="Drag to change the width. Double-click to put it back."
            className={`pointer-events-auto absolute inset-y-4 w-1.5 cursor-col-resize touch-none rounded-full outline-none hover:bg-ink/20 focus-visible:bg-ink/30 ${side === "left" ? "-left-3" : "-right-3"} ${dragging ? "bg-ink/20" : ""}`}
            onPointerDown={(e) => e.button === 0 && (e.currentTarget.setPointerCapture(e.pointerId), setDragging(true))}
            onPointerMove={(e) => dragging && drag(e.clientX)}
            onLostPointerCapture={() => setDragging(false)}
            onDoubleClick={() => setSettings({ chatWidth: CHAT_WIDTH })}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -40, ArrowRight: 40 }[e.key];
              if (!by) return;
              e.preventDefault();
              keep(column.current!.offsetWidth + (side === "left" ? -by : by));
            }}
          />
        ))}
      </div>
    </div>
  );
}
