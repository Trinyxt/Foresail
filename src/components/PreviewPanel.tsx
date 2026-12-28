import { ArrowClockwise, ArrowSquareOut, Camera, CaretDown, DeviceMobile, DeviceTablet, Monitor, X } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { native, openLink } from "../lib/native";
import { isRemote } from "../lib/places";
import { drawPicture, localPage, offerFile, pagesOf, portOf, reach, toFile } from "../lib/preview";
import { threadById, useStore } from "../lib/store";
import { runInTerminal } from "../lib/terminals";
import type { Head } from "../lib/types";
import { Button, IconButton, Option, Popover } from "./ui";

const SIZES = [
  { id: "full", name: "As wide as the panel", Icon: Monitor },
  { id: "tablet", name: "Tablet size", Icon: DeviceTablet, width: 820, height: 1180 },
  { id: "phone", name: "Phone size", Icon: DeviceMobile, width: 390, height: 844 },
] as const;
const MIN = 380;

/** The page or window a chat is working on, live. */
export function PreviewPanel({ thread }: { thread: Head }) {
  const saved = useStore((s) => s.previewWidth);
  const kept = useStore((s) => s.previews[thread.id]);
  const [dragging, setDragging] = useState(false);
  const [room, setRoom] = useState(innerWidth);
  // The chat always keeps some room.
  const width = Math.min(Math.max(saved, MIN), Math.max(MIN, room - 640));
  const tab = kept?.tab ?? "page";
  const keep = (d: Partial<NonNullable<typeof kept>>) => useStore.setState((s) => ({ previews: { ...s.previews, [thread.id]: { ...s.previews[thread.id], ...d } } }));
  const close = () => useStore.setState({ preview: null });
  useEffect(() => {
    const measure = () => setRoom(innerWidth);
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);

  return (
    <motion.aside
      aria-label="Preview"
      className="relative z-20 h-full shrink-0 overflow-hidden outline-none max-[1100px]:absolute max-[1100px]:right-0 max-[1100px]:bottom-0 max-[1100px]:h-[calc(100%-52px)] max-[1100px]:shadow-lift"
      initial={{ width: 0 }} animate={{ width }} exit={{ width: 0 }}
      transition={dragging ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 42 }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}
    >
      <div
        role="separator" aria-orientation="vertical" aria-label="Preview width" aria-valuenow={width} tabIndex={0}
        className="absolute inset-y-4 left-0 z-10 w-1.5 cursor-col-resize rounded-full hover:bg-ink/20 focus-visible:bg-ink/30"
        onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), setDragging(true))}
        onPointerMove={(e) => dragging && useStore.setState({ previewWidth: Math.round(Math.max(MIN, innerWidth - e.clientX)) })}
        onPointerUp={() => setDragging(false)}
        onKeyDown={(e) => {
          const by = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
          if (by) useStore.setState({ previewWidth: Math.max(MIN, width + by) });
        }}
      />
      <div className="flex h-full flex-col pr-3 pb-3 pl-1.5" style={{ width }}>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-raised ring-1 ring-line ring-inset">
          <div className="flex items-center gap-1 py-3 pr-3 pl-5">
            <h2 className="mr-3 font-semibold">Preview</h2>
            {(["page", "window"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={tab === t} onClick={() => keep({ tab: t })} className="h-8 rounded-md px-2.5 text-sm text-soft transition-colors hover:text-ink aria-pressed:bg-ink/8 aria-pressed:text-ink">{t === "page" ? "Web page" : "App window"}</button>
            ))}
            <IconButton label="Close preview" className="ml-auto" onClick={close}><X size={17} /></IconButton>
          </div>
          {tab === "page" ? <Page key={thread.id} thread={thread} url={kept?.url} dragging={dragging} onUrl={(url) => keep({ url })} /> : <AppWindow key={thread.id} thread={thread} />}
        </div>
      </div>
    </motion.aside>
  );
}

/** Starts the project in the chat's terminal, with the command it most likely has. */
function Start({ thread }: { thread: Head }) {
  const [command, setCommand] = useState("");
  useEffect(() => {
    let here = true;
    native.previewSuggest(thread.cwd).then((c) => here && setCommand(c ?? "")).catch(() => {});
    return () => void (here = false);
  }, [thread.cwd]);
  if (!command) return null;
  return <Button solid onClick={() => runInTerminal(thread.id, command)}>Run {command}</Button>;
}

function Page({ thread, url, dragging, onUrl }: { thread: Head; url?: string; dragging: boolean; onUrl: (url: string) => void }) {
  const served = useStore((s) => s.served[thread.id]);
  const busy = thread.status === "working";
  const said = useMemo(() => pagesOf(threadById(thread.id)?.items ?? []), [thread.id, busy, thread.updatedAt]);
  const pages = [...new Set([...(served ?? []), ...said])];
  const now = url ?? pages[0];
  const [typed, setTyped] = useState(now ?? "");
  const [error, setError] = useState("");
  const [size, setSize] = useState<(typeof SIZES)[number]>(SIZES[0]);
  const [turn, setTurn] = useState(0);
  const [at, setAt] = useState<string>();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => setTyped(now ?? ""), [now]);
  // A server the project starts next takes over from the page that was showing.
  useEffect(() => {
    if (served?.[0]) onUrl(served[0]);
  }, [served?.[0]]);
  useEffect(() => {
    const watch = new ResizeObserver(() => stage.current && setBox({ width: stage.current.clientWidth, height: stage.current.clientHeight }));
    watch.observe(stage.current!);
    return () => watch.disconnect();
  }, []);
  // Shows up by itself once something answers there, and says so when nothing does any more.
  useEffect(() => {
    setAt(undefined);
    setError("");
    if (!now) return;
    let here = true;
    let timer = 0;
    let there = "";
    const ask = async () => {
      try {
        there ||= await reach(now, thread.cwd);
        const ready = await native.previewReady(portOf(there));
        if (here) setAt(ready ? there : undefined);
        // The way to another computer may have closed, and gets opened again.
        if (!ready) there = "";
      } catch (e) {
        there = "";
        if (here) setError(String(e));
      }
      if (here) timer = window.setTimeout(ask, 2000);
    };
    ask();
    return () => void ((here = false), clearTimeout(timer));
  }, [now, thread.cwd]);

  const go = () => {
    const page = localPage(typed);
    if (!page) return setError("Only pages on this PC show up here, like localhost:3000. Open others in your browser.");
    setError("");
    if (page === now) setTurn(turn + 1);
    onUrl(page);
  };
  const show = async () => {
    try {
      const data = await native.previewPicture(null);
      const canvas = document.createElement("canvas");
      const [w] = new Uint32Array(data, 0, 2);
      drawPicture(data, canvas, frame.current!.getBoundingClientRect(), w / innerWidth);
      offerFile(thread.id, await toFile(canvas, "Preview.png"));
    } catch (e) {
      setError(`Couldn't take a picture. ${e}`);
    }
  };
  const fixed = "width" in size ? size : undefined;
  const scale = fixed ? Math.min(1, (box.width - 24) / fixed.width, (box.height - 24) / fixed.height) : 1;

  return (
    <>
      <form className="flex items-center gap-1 px-3 pb-3" onSubmit={(e) => (e.preventDefault(), go())}>
        <IconButton label="Reload" disabled={!at} onClick={() => setTurn(turn + 1)}><ArrowClockwise size={16} /></IconButton>
        <input aria-label="Address" spellCheck={false} placeholder="localhost:3000" value={typed} onChange={(e) => setTyped(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg bg-ground px-3 text-sm ring-1 ring-line ring-inset select-text placeholder:text-soft focus:ring-ink/50" />
        {pages.length > 1 && (
          <Popover label="Pages that are running" up={false} align="right" width={280} trigger={<CaretDown size={13} />}>
            {(close) => pages.map((p) => <Option key={p} checked={p === now} onSelect={() => (onUrl(p), close())}>{p.replace(/^https?:\/\/|\/$/g, "")}</Option>)}
          </Popover>
        )}
        {SIZES.map((s) => <IconButton key={s.id} label={s.name} aria-pressed={size === s} onClick={() => setSize(s)}><s.Icon size={17} /></IconButton>)}
        <IconButton label="Attach a picture of it to your message" disabled={!at} onClick={show}><Camera size={17} /></IconButton>
        <IconButton label="Open in your browser" disabled={!at} onClick={() => at && openLink(at)}><ArrowSquareOut size={17} /></IconButton>
      </form>
      {error && <p role="alert" className="px-5 pb-3 text-sm leading-snug text-cut">{error}</p>}
      <div ref={stage} className="relative min-h-0 flex-1 overflow-hidden bg-sunk">
        {at ? (
          <iframe
            ref={frame}
            key={`${at} ${turn}`}
            title="The project's page"
            src={at}
            // It can do what a page does, but not take this app's window over.
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
            className={`absolute bg-white ${dragging ? "pointer-events-none" : ""} ${fixed ? "rounded-lg shadow-lift" : "inset-0 size-full"}`}
            style={fixed && { width: fixed.width, height: fixed.height, transform: `scale(${scale})`, transformOrigin: "0 0", left: (box.width - fixed.width * scale) / 2, top: 12 }}
          />
        ) : (
          <div className="grid h-full place-content-center justify-items-center gap-4 px-8 text-center text-sm leading-relaxed text-soft">
            <p className="max-w-[36ch]">{now ? `Nothing is running at ${now.replace(/^https?:\/\/|\/$/g, "")} right now. It shows up here as soon as it is.` : `Start the project and its page shows up here by itself. You can also ask the agent to${isRemote(thread.cwd) ? ", or start it in the chat's terminal" : ""}.`}</p>
            <Start thread={thread} />
          </div>
        )}
      </div>
    </>
  );
}

function AppWindow({ thread }: { thread: Head }) {
  const [all, setAll] = useState<{ id: string; title: string; own: boolean }[]>([]);
  const [picked, setPicked] = useState<string>();
  const [error, setError] = useState("");
  const [seen, setSeen] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const away = isRemote(thread.cwd);
  const own = all.find((w) => w.own);
  const now = all.find((w) => w.id === picked) ?? own;

  useEffect(() => {
    if (away) return;
    let here = true;
    const look = () => document.hidden || native.previewWindows(thread.cwd).then((w) => here && setAll(w)).catch(() => {});
    look();
    const timer = window.setInterval(look, 2000);
    return () => void ((here = false), clearInterval(timer));
  }, [thread.cwd]);
  useEffect(() => {
    setSeen(false);
    setError("");
    if (!now) return;
    let here = true;
    let timer = 0;
    const draw = async () => {
      try {
        const data = document.hidden ? undefined : await native.previewPicture(now.id);
        if (here && data && canvas.current) (drawPicture(data, canvas.current), setSeen(true), setError(""));
      } catch (e) {
        if (here) setError(/CLOSED/.test(String(e)) ? "" : /SMALL/.test(String(e)) ? "It's minimised. Open it again to see it here." : String(e));
      }
      if (here) timer = window.setTimeout(draw, 700);
    };
    draw();
    return () => void ((here = false), clearTimeout(timer));
  }, [now?.id]);

  if (away) return <p className="px-5 text-sm leading-relaxed text-soft">This chat works on another computer, so its windows can't be shown here. Web pages can.</p>;
  return (
    <>
      <div className="flex items-center gap-1 px-3 pb-3">
        <Popover label="Window" up={false} width={340} trigger={<><span className="truncate">{now?.title ?? "Pick a window"}</span><CaretDown size={11} className="shrink-0" /></>}>
          {(close) => (all.length ? [...all].sort((a, b) => +b.own - +a.own).map((w) => <Option key={w.id} checked={w.id === now?.id} hint={w.own ? "From this project" : undefined} onSelect={() => (setPicked(w.id), close())}><span className="truncate">{w.title}</span></Option>) : <p className="px-3 py-2 text-sm text-soft">No windows are open.</p>)}
        </Popover>
        <IconButton label="Attach a picture of it to your message" className="ml-auto" disabled={!seen} onClick={async () => offerFile(thread.id, await toFile(canvas.current!, "App window.png"))}><Camera size={17} /></IconButton>
      </div>
      {error && <p role="status" className="px-5 pb-3 text-sm leading-snug text-soft">{error}</p>}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-sunk">
        {now ? <canvas ref={canvas} role="img" aria-label={`Live picture of ${now.title}`} className="size-full object-contain p-3" /> : (
          <div className="grid h-full place-content-center justify-items-center gap-4 px-8 text-center text-sm leading-relaxed text-soft">
            <p className="max-w-[36ch]">Start the project and its window shows up here by itself, or pick any open window above. It's only a picture, so click in the window itself to use it.</p>
            <Start thread={thread} />
          </div>
        )}
      </div>
    </>
  );
}
