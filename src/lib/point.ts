/** Pointing at a part of the page in the preview, and saying what should change about it. */
import { uid } from "./store";

export interface Point {
  id: string;
  kind: string;
  text: string;
  selector: string;
  html: string;
  component: string;
  file: string;
  width: number;
  height: number;
  path: string;
  /** What should change. */
  words: string;
}

/** Ones that haven't been sent, so looking at another chat doesn't lose them. */
export const unsentPoints = new Map<string, Point[]>();

const line = (v: unknown, most: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, most);

/** What the page says was clicked. It's only believed as far as its words go: nothing in it is anything but text. */
export function readPoint(picked: Record<string, unknown> | undefined): Point | undefined {
  if (!picked || typeof picked !== "object" || !line(picked.selector, 400)) return;
  const size = (v: unknown) => Math.max(0, Math.min(99_999, Math.round(Number(v)) || 0));
  return { id: uid(), words: "", kind: line(picked.kind, 30) || "Box", text: line(picked.text, 60), selector: line(picked.selector, 400), html: line(picked.html, 400), component: line(picked.component, 80), file: line(picked.file, 220), width: size(picked.width), height: size(picked.height), path: line(picked.path, 500) };
}

export const pointName = (p: Pick<Point, "kind" | "text">) => `${p.kind}${p.text ? ` "${p.text}"` : ""}`;

/** What the agent gets, and what's shown for it in the chat. */
export function pointMessage(points: Point[], url: string) {
  const at = (p: Point) => {
    try {
      const { origin } = new URL(url);
      const whole = new URL(p.path || "/", url);
      return whole.origin === origin ? whole.href : url;
    } catch {
      return url;
    }
  };
  const pages = [...new Set(points.map(at))];
  const each = points.map((p, i) => {
    const about = [`It's: ${pointName(p)}, ${p.width} by ${p.height}`, pages.length > 1 && `Page: ${at(p)}`, `Selector: ${p.selector}`, (p.component || p.file) && `Drawn by: ${[p.component, p.file].filter(Boolean).join(", in ")}`, p.html && `HTML: ${p.html}`];
    return `${points.length > 1 ? `${i + 1}. ` : ""}${p.words.trim()}\n${about.filter(Boolean).map((l) => `   ${l}`).join("\n")}`;
  });
  return {
    text: `I pointed at ${points.length === 1 ? "a part" : `${points.length} parts`} of the page${pages.length === 1 ? ` ${pages[0]}` : ""} and want this changed:\n\n${each.join("\n\n")}\n\n(The details under each were read from the page, to help you find it in the code. Change only what I asked for.)`,
    display: points.length === 1 ? `${pointName(points[0])}: ${points[0].words.trim()}` : points.map((p, i) => `${i + 1}. ${pointName(p)}: ${p.words.trim()}`).join("\n"),
  };
}
