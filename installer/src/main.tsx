import { X } from "@phosphor-icons/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion, MotionConfig, useAnimationFrame, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";

interface Info { removing: boolean; version: string; installed: string | null; folder: string; desktop: boolean }

/** In a browser there's nothing to install, so it only pretends. Add ?remove or ?update to the address for the others. */
const pretend: Record<string, () => unknown> = {
  info: () => ({ removing: location.search === "?remove", version: "0.1.0", installed: location.search ? "0.0.9" : null, folder: "C:\\Users\\you\\AppData\\Local\\Programs\\Foresail", desktop: true }),
  pick: () => "D:\\Apps\\Foresail",
};
const call = <T,>(name: string, args?: Record<string, unknown>) => (isTauri() ? invoke<T>(name, args) : Promise.resolve(pretend[name]?.() as T));
const close = () => (isTauri() ? getCurrentWindow().close() : undefined);

const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = () => void (document.documentElement.dataset.theme = dark.matches ? "dark" : "light");
dark.addEventListener("change", theme);
theme();

/** How high the water is at `x`. Still, it's the wave in the logo. Rough, it's longer, taller and moving. */
const water = (x: number, rough: number, drift: number) => 951 - (18 + 22 * rough) * Math.cos((2 * Math.PI * (x - 628)) / (300 + 240 * rough) - drift);

/** The app's logo. The boat rides the waves while it's being installed, and its sails come down when it's removed. */
function Logo({ riding, lowered }: { riding: boolean; lowered: boolean }) {
  const boat = useRef<SVGGElement>(null);
  const wave = useRef<SVGPathElement>(null);
  const sea = useRef({ rough: 0, drift: 0, way: 0 });
  const still = useReducedMotion();
  useAnimationFrame((_, delta) => {
    const s = sea.current;
    const goal = riding && !still ? 1 : 0;
    if (!goal && !s.rough) return;
    const step = Math.min(delta, 50) / 1000;
    s.rough += (goal - s.rough) * (1 - Math.exp(-step * 3.5));
    s.way += step * 2.1;
    s.drift += step * 2.4;
    if (!goal && s.rough < 0.004) sea.current = { rough: 0, drift: 0, way: 0 };
    const { rough, way } = sea.current;
    // It calms down into the logo's own wave.
    const drift = sea.current.drift * rough;
    const from = 272 - 180 * rough;
    const to = 981 + 180 * rough;
    const at = Array.from({ length: 49 }, (_, i) => from + ((to - from) * i) / 48);
    wave.current?.setAttribute("d", `M${at.map((x) => `${x.toFixed(1)} ${water(x, rough, drift).toFixed(1)}`).join(" L")}`);
    const across = 105 * rough * Math.sin(way);
    const middle = 627 + across;
    const slope = Math.atan((water(middle + 60, rough, drift) - water(middle - 60, rough, drift)) / 120);
    boat.current?.setAttribute("transform", `translate(${across.toFixed(1)} ${((water(middle, rough, drift) - 933) * rough).toFixed(1)}) rotate(${((slope * 180 * 0.5 * rough) / Math.PI).toFixed(2)} 627 880)`);
  });
  const sail = { style: { transformBox: "view-box", transformOrigin: "0 702px" }, initial: false, animate: { scaleY: lowered ? 0 : 1 }, transition: { type: "spring", duration: 0.7, bounce: 0.1 } } as const;
  return (
    <svg aria-hidden viewBox="121 124 1012 1012" className="size-24">
      <radialGradient id="sea" gradientUnits="userSpaceOnUse" cx="270" cy="190" r="960">
        <stop stopColor="#0c93fe" /><stop offset=".27" stopColor="#036ff6" /><stop offset=".48" stopColor="#0058e9" /><stop offset=".7" stopColor="#004ce0" /><stop offset="1" stopColor="#0048d9" />
      </radialGradient>
      <clipPath id="edge"><rect x="121" y="124" width="1012" height="1012" rx="272" /></clipPath>
      <g clipPath="url(#edge)">
        <rect x="121" y="124" width="1012" height="1012" fill="url(#sea)" />
        <g ref={boat}>
          <motion.path {...sail} d="M642 246 C590 410 470 590 319 702 H642 Z" fill="#fff" />
          <motion.path {...sail} d="M681 330 C790 415 880 550 919 702 H681 Q690 515 681 330 Z" fill="#ffc419" />
          <path d="M295 746 H959 Q976 746 971 766 C940 840 880 901 810 901 H445 C375 901 315 840 283 766 Q278 746 295 746 Z" fill="#012369" />
        </g>
        <path ref={wave} d="M272 942 C290 936 308 933 328 933 C395 933 420 969 485 969 C550 969 565 935 628 935 C692 935 712 969 777 969 C842 969 862 933 928 933 C948 933 964 936 981 942" fill="none" stroke="#8fccfb" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

function Check({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex w-fit items-center gap-2.5 text-sm">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-ink" />
      {children}
    </label>
  );
}

function Setup() {
  const [info, setInfo] = useState<Info>();
  const [folder, setFolder] = useState("");
  const [desktop, setDesktop] = useState(true);
  const [data, setData] = useState(false);
  const [stage, setStage] = useState<"ready" | "busy" | "done">("ready");
  const [error, setError] = useState("");

  useEffect(() => {
    call<Info>("info").then((i) => (setInfo(i), setFolder(i.folder), setDesktop(i.desktop)), (e) => setError(String(e)));
  }, []);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => e.key === "Escape" && stage !== "busy" && close();
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, [stage]);

  if (!info) return <p role="alert" className="p-10 text-sm text-cut">{error}</p>;
  const { removing, installed, version } = info;
  const done = stage === "done";
  const busy = stage === "busy";
  const update = !!installed && installed !== version;

  const run = async () => {
    setStage("busy");
    setError("");
    try {
      // Copying takes a moment at most, so the boat gets time to go across and back.
      await (removing ? call("uninstall", { data }) : Promise.all([call("install", { folder, desktop }), new Promise((r) => setTimeout(r, 3200))]));
      setStage("done");
    } catch (e) {
      setError(String(e));
      setStage("ready");
    }
  };
  const open = () => call("open").then(close, (e) => setError(`Couldn't open it. ${e}`));

  const title = removing ? (done ? "Foresail is removed" : "Remove Foresail?") : done ? "Foresail is ready" : update ? "Update Foresail" : installed ? "Reinstall Foresail" : "Install Foresail";
  const text = removing
    ? done
      ? data ? "Your chats and settings are deleted too." : "Your chats and settings are still here if you install it again."
      : "Your projects, and anything your agents made, stay where they are."
    : done
      ? "It's in the Start menu. Next time, open it from there."
      : update ? `You have version ${installed}. This updates it to ${version} and keeps your chats and settings.` : "Run Claude Code, Codex and your other coding agents in one place.";

  return (
    <MotionConfig reducedMotion="user">
      <main className="flex h-full flex-col">
        <div data-tauri-drag-region className="flex h-11 shrink-0 justify-end p-2">
          <button type="button" aria-label="Close" disabled={busy} onClick={close} className="grid size-8 place-items-center rounded-md text-soft hover:bg-ink/8 hover:text-ink disabled:opacity-40"><X size={16} /></button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col px-10 pb-9">
          <Logo riding={busy && !removing} lowered={done && removing} />
          <h1 className="mt-6 text-[34px] leading-tight font-light tracking-[-0.035em]">{title}</h1>
          <p className="mt-2 leading-relaxed text-soft">{text}</p>

          {!done && !removing && (
            <div className="mt-6 space-y-3.5">
              <div className="flex items-baseline gap-3 text-sm">
                <p className="min-w-0 truncate select-text" title={folder}><span className="text-soft">Goes in </span>{folder}</p>
                <button type="button" disabled={busy} onClick={() => call<string | null>("pick", { folder }).then((f) => f && setFolder(f))} className="shrink-0 font-medium underline decoration-line decoration-2 underline-offset-4 hover:decoration-ink">Change</button>
              </div>
              <Check on={desktop} onChange={setDesktop}>Add a desktop shortcut</Check>
            </div>
          )}
          {!done && removing && <div className="mt-6"><Check on={data} onChange={setData}>Also delete my chats, settings and saved API keys</Check></div>}

          <div className="mt-auto flex items-center gap-4">
            <p role={error ? "alert" : "status"} className={`min-w-0 flex-1 text-sm leading-snug ${error ? "text-cut" : "text-soft"}`}>{error || (busy ? (removing ? "Removing" : "Installing") : !done && !removing ? `Version ${version}` : "")}</p>
            <button
              type="button"
              autoFocus
              disabled={busy}
              onClick={done ? (removing ? close : open) : run}
              className={`h-10 shrink-0 rounded-lg px-5 text-[15px] font-medium text-ground transition hover:opacity-85 active:translate-y-px disabled:opacity-40 ${removing && !done ? "bg-cut" : "bg-ink"}`}
            >
              {done ? (removing ? "Close" : "Open Foresail") : removing ? (data ? "Remove everything" : "Remove") : update ? "Update" : installed ? "Reinstall" : "Install"}
            </button>
          </div>
        </div>
      </main>
    </MotionConfig>
  );
}

createRoot(document.getElementById("root")!).render(<Setup />);
