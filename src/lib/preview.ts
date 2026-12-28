/** Pages and windows a project shows while it runs, next to the chat that's working on it. */
import { native } from "./native";
import { placeOf } from "./places";
import { useStore } from "./store";
import type { Item } from "./types";

const LOCAL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?!\.?[\w-])(?:\/[^\s"'<>`)\]\\]*)?/gi;
// eslint-disable-next-line no-control-regex
const COLOURS = /\x1b\[[\d;?]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Puts an address the way a browser wants it. Nothing when it isn't a page on this PC. */
export function localPage(typed: string) {
  const text = typed.trim();
  const whole = /^\d{2,5}(\/.*)?$/.test(text) ? `http://localhost:${text}` : /^https?:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(whole);
    if (["0.0.0.0", "[::]", "[::1]"].includes(url.hostname)) url.hostname = "localhost";
    return ["localhost", "127.0.0.1"].includes(url.hostname) ? url.href : undefined;
  } catch {
    return;
  }
}

export const portOf = (url: string) => Number(new URL(url).port) || (url.startsWith("https") ? 443 : 80);

/** Addresses of pages on this PC in what a program printed, the last one first. */
export function pagesIn(text: string) {
  const all = [...text.replace(COLOURS, "").matchAll(LOCAL)].flatMap((m) => localPage(m[0].replace(/[.,;:]+$/, "")) ?? []);
  return [...new Set(all.reverse())];
}

/** Pages that a chat's agent or its commands said are there. */
export const pagesOf = (items: Item[]) =>
  [...new Set(items.slice(-200).reverse().flatMap((i) => (i.kind === "shell" || i.kind === "tool" ? pagesIn(i.output ?? "") : i.kind === "text" ? pagesIn(i.text) : [])))].slice(0, 6);

const tails = new Map<string, string>();
const decoder = new TextDecoder();

/** Looks through what a chat's terminal prints for the address of a page. */
export function hearTerminal(id: string, data: Uint8Array) {
  const text = (tails.get(id) ?? "") + decoder.decode(data);
  tails.set(id, text.slice(-400));
  if (!/https?:/i.test(text)) return;
  // The last bit may not be all there yet.
  const [page] = pagesIn(text.slice(0, Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1));
  if (page) useStore.setState((s) => (s.served[id]?.[0] === page ? s : { served: { ...s.served, [id]: [page, ...(s.served[id] ?? []).filter((p) => p !== page)].slice(0, 6) } }));
}

/** Where a page of this chat can be reached from here. On another computer, that takes a way through. */
export async function reach(url: string, cwd: string) {
  const place = placeOf(cwd);
  if (!place) return url;
  const at = new URL(url);
  at.port = String(await native.previewWay(place.host, portOf(url)));
  return at.href;
}

/** A picture from the desktop side: its width and height, then its pixels. */
export function drawPicture(data: ArrayBuffer, canvas: HTMLCanvasElement, part?: DOMRect, scale = 1) {
  const [w, h] = new Uint32Array(data, 0, 2);
  const image = new ImageData(new Uint8ClampedArray(data, 8), w, h);
  const x = Math.round((part?.x ?? 0) * scale), y = Math.round((part?.y ?? 0) * scale);
  canvas.width = part ? Math.round(part.width * scale) : w;
  canvas.height = part ? Math.round(part.height * scale) : h;
  canvas.getContext("2d")!.putImageData(image, -x, -y);
}

export const toFile = (canvas: HTMLCanvasElement, name: string) =>
  new Promise<File>((done, fail) => canvas.toBlob((b) => (b ? done(new File([b], name, { type: "image/png" })) : fail(new Error("Couldn't make the picture."))), "image/png"));

/** Attaches a file to the message that's being written in a chat. */
export const offerFile = (id: string, file: File) => dispatchEvent(new CustomEvent("offer-file", { detail: { id, file } }));
