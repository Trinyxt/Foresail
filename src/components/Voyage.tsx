import { useEffect, useRef, useState } from "react";
import { version } from "../../package.json";
import { HULL, JIB, SAIL, water } from "../lib/boat";
import { desktop } from "../lib/native";
import { useStore } from "../lib/store";

/** The version that was open last time. */
const before = desktop ? localStorage.getItem("opened") : version;

/** How long the boat is on its way at least, and how long the sky and the water take to part. */
const RIDE = 2100;
const PART = 1150;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const easeOut = (n: number) => 1 - (1 - n) ** 3;
/** Lets go gently, then moves off with some weight. */
const easeAway = (n: number) => (n < 0.5 ? 8 * n ** 4 : 1 - (2 - 2 * n) ** 4 / 2);

/** The first time a new version opens, the boat rides in while the app loads, and then the sky and the water part from the horizon outwards. */
export function Voyage() {
  const ready = useStore((s) => s.ready);
  // Versions before this one didn't keep track. Someone who has used the app before must have updated.
  const used = useStore((s) => s.ready && (s.projects.length > 0 || s.threads.length > 0));
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (desktop && ready) localStorage.setItem("opened", version);
  }, [ready]);
  if (over || before === version || (!before && !used)) return null;
  return <Sea onOver={() => setOver(true)} />;
}

function Sea({ onOver }: { onOver: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const boat = useRef<SVGGElement>(null);
  const far = useRef<SVGPathElement>(null);
  const near = useRef<SVGPathElement>(null);
  const crest = useRef<SVGPathElement>(null);
  const sky = useRef<SVGGElement>(null);
  const air = useRef<SVGPathElement>(null);
  const rim = useRef<SVGPathElement>(null);
  const sea = useRef<SVGGElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const over = useRef(onOver);
  over.current = onOver;

  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let began = 0;
    let opened = 0;
    let hurry = false;
    const draw = (now: number) => {
      const el = box.current!;
      began ||= now;
      const t = now - began;
      if (!opened && useStore.getState().ready && (hurry || t > (still ? 1100 : RIDE))) opened = now;
      const out = opened ? clamp((now - opened) / (still ? 250 : PART)) : 0;
      if (out === 1) return over.current();
      frame = requestAnimationFrame(draw);

      const { clientWidth: w, clientHeight: h } = el;
      const scale = Math.min(0.32, w / 3000, h / 2000);
      const x = w / 2;
      const y = h * 0.5;
      const come = still ? 1 : easeOut(clamp(t / 900));
      const rough = still ? 0 : 1;
      const seconds = still ? 0 : t / 1000;
      // From the logo's measurements to the window's, with the boat's middle at `x` and the water at `y`.
      const line = (height: number, drift: number, slow: number) =>
        Array.from({ length: Math.ceil(w / 14) + 2 }, (_, i) => `${i ? "L" : "M"}${i * 14} ${(height + (water((i * 14 - x) / scale / slow + 627, rough, drift) - 951) * scale).toFixed(1)}`).join("");
      const level = y + 75 * scale + (1 - come) * h * 0.3;
      const drift = seconds * 2.4;
      const front = line(level, drift, 1);
      crest.current!.setAttribute("d", front);
      air.current!.setAttribute("d", `${front}V-20H0Z`);
      rim.current!.setAttribute("d", front);
      near.current!.setAttribute("d", `${front}V${h + 20}H0Z`);
      far.current!.setAttribute("d", `${line(level - 46 * scale, 1.7 - drift * 0.6, 1.7)}V${h + 20}H0Z`);

      const away = still ? 0 : easeAway(out);
      // It catches the wind as the water carries it down.
      const across = still ? 0 : 40 * Math.sin(seconds * 2.1) - (1 - come) * (w / scale) * 0.35 + away * (w / scale) * 0.12;
      const middle = 627 + across;
      const up = water(middle, rough, drift) - 951;
      const slope = Math.atan((water(middle + 60, rough, drift) - water(middle - 60, rough, drift)) / 120);
      boat.current!.setAttribute(
        "transform",
        `translate(${(x + across * scale).toFixed(1)} ${(level + (up - 15) * scale).toFixed(1)}) scale(${scale.toFixed(4)}) rotate(${((slope * 180 * 0.5) / Math.PI).toFixed(2)}) translate(-627 -880)`,
      );
      // In the middle of the water, right under the boat.
      words.current!.style.top = `${(y + 75 * scale + h) / 2}px`;
      words.current!.style.opacity = String(Math.min(clamp((t - 250) / 400), 1 - clamp(out * 4)));

      if (still) el.style.opacity = String(1 - out);
      sky.current!.setAttribute("transform", `translate(0 ${(-away * (level + 40)).toFixed(1)})`);
      // Far enough that the mast is gone too.
      sea.current!.setAttribute("transform", `translate(0 ${(away * (h - level + 780 * scale)).toFixed(1)})`);
    };
    frame = requestAnimationFrame(draw);
    const skip = () => void (hurry = true);
    addEventListener("keydown", skip);
    addEventListener("pointerdown", skip);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("keydown", skip);
      removeEventListener("pointerdown", skip);
    };
  }, []);

  return (
    <div ref={box} data-voyage className="fixed inset-0 z-[1000] overflow-hidden text-white">
      <svg aria-hidden className="absolute inset-0 size-full">
        <radialGradient id="voyage-sky" cx=".15" cy=".1" r="1.05">
          <stop stopColor="#0c93fe" /><stop offset=".35" stopColor="#036ff6" /><stop offset=".62" stopColor="#0058e9" /><stop offset="1" stopColor="#0048d9" />
        </radialGradient>
        <g ref={sky}>
          <path ref={air} fill="url(#voyage-sky)" />
          <path ref={rim} fill="none" stroke="#8fccfb" strokeWidth="9" />
        </g>
        <g ref={sea}>
          <path ref={far} fill="#0769f2" />
          <g ref={boat}>
            <path d={SAIL} fill="#fff" /><path d={JIB} fill="#ffc419" /><path d={HULL} fill="#012369" />
          </g>
          <path ref={near} fill="#0043cc" />
          <path ref={crest} fill="none" stroke="#8fccfb" strokeWidth="9" />
        </g>
      </svg>
      <p ref={words} role="status" className="absolute inset-x-0 -translate-y-1/2 text-center text-xl font-medium opacity-0">Updated to {version}</p>
    </div>
  );
}
