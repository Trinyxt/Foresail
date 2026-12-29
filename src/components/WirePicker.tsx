import { useState } from "react";
import { contrast, readHex, toHex, toHsv, type Hsv } from "../lib/colour";
import { useStore } from "../lib/store";
import { WIRE_COLORS } from "../lib/types";

/** The ready-made colours and one of your own, for a form. */
export function WirePicker({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  const [own, setOwn] = useState(!WIRE_COLORS.includes(value));
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Wire colour</legend>
      <div className="flex gap-2">
        <Ready value={value} onPick={onPick} />
        <button type="button" aria-expanded={own} onClick={() => setOwn(!own)} className="h-8 shrink-0 rounded-md px-2.5 text-sm font-medium text-soft hover:bg-ink/6 hover:text-ink aria-expanded:bg-ink/12 aria-expanded:text-ink">Custom</button>
      </div>
      {own && <div className="mt-3 max-w-[320px]"><Mixer wire value={value} onPick={onPick} /></div>}
    </fieldset>
  );
}

/** The same, for a small panel. */
export function WirePanel({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  return (
    <div className="p-1.5">
      <div className="mb-3 grid grid-cols-4 gap-1"><Ready value={value} onPick={onPick} /></div>
      <Mixer wire value={value} onPick={onPick} />
    </div>
  );
}

const Ready = ({ value, onPick }: { value: string; onPick: (color: string) => void }) =>
  WIRE_COLORS.map((c) => (
    <button key={c} type="button" data-option data-focus={value === c || undefined} aria-label={c} aria-pressed={value === c} onClick={() => onPick(c)} className="grid h-8 flex-1 place-items-center rounded-md hover:bg-ink/6 aria-pressed:bg-ink/12">
      <span className="h-[3px] w-3/4 rounded-full" style={{ background: c }} />
    </button>
  ));

/** Fainter than this and a wire gets lost. The faintest ready-made one is above it on every look. */
export const FAINT = 1.4;

/** Mixes any colour. */
export function Mixer({ value, onPick, wire }: { value: string; onPick: (color: string) => void; wire?: boolean }) {
  // Kept apart from the colour itself, which forgets its hue when it's grey or black.
  const [mix, setMix] = useState<Hsv>(() => toHsv(value));
  const [typed, setTyped] = useState<string | null>(null);
  useStore((s) => s.look);
  const now = toHex(mix) === value ? mix : toHsv(value);
  const [h, s, v] = now;
  const slide = (at: number, to: number) => {
    const next = now.map((x, i) => (i === at ? to : x)) as Hsv;
    setMix(next);
    setTyped(null);
    onPick(toHex(next));
  };
  const faint = wire && contrast(value, getComputedStyle(document.documentElement).getPropertyValue("--ground").trim()) < FAINT;
  const sliders: [string, number, number, string][] = [
    ["Colour", h, 359, [0, 60, 120, 180, 240, 300, 359].map((x) => toHex([x, 100, 100])).join()],
    ["Strength", s, 100, `${toHex([h, 0, v])}, ${toHex([h, 100, v])}`],
    ["Brightness", v, 100, `#000000, ${toHex([h, s, 100])}`],
  ];
  return (
    <div className="space-y-2.5">
      {sliders.map(([name, at, max, track], i) => (
        <label key={name} className="flex items-center gap-3 text-[13px] text-soft">
          <span className="w-[68px] shrink-0">{name}</span>
          <input type="range" min={0} max={max} value={Math.round(at)} onChange={(e) => slide(i, +e.target.value)} className="mixer" style={{ background: `linear-gradient(to right, ${track})` }} />
        </label>
      ))}
      <label className="flex items-center gap-3 text-[13px] text-soft">
        <span className="w-[68px] shrink-0">Code</span>
        <input
          spellCheck={false}
          maxLength={7}
          value={typed ?? value}
          aria-invalid={typed !== null && !readHex(typed)}
          onChange={(e) => {
            setTyped(e.target.value);
            const hex = readHex(e.target.value);
            if (hex) onPick(hex);
          }}
          onBlur={() => setTyped(null)}
          // Enter shouldn't send the form it's in.
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), setTyped(null))}
          className="h-8 w-24 rounded-md bg-ground px-2 font-mono text-[13px] text-ink ring-1 ring-line ring-inset select-text focus:ring-ink/50 aria-invalid:ring-cut"
        />
      </label>
      {faint && <p role="status" className="text-[13px] leading-snug text-soft">This is hard to see on the background you're using.</p>}
    </div>
  );
}
