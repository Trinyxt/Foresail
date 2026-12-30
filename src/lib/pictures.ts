import { native } from "./native";
import { onHost, placeOf } from "./places";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon" };

const X = "[^\\n\\\\`<>\"|?*";
/** A path in ordinary words, or code, which is left as it is. */
const PATHS = new RegExp(`^ {0,3}(\`{3,}|~{3,})[^]*?(?:^ {0,3}\\1|$(?![^]))|\`[^\`\\n]+\`|(?<![\\w/\\\\])(?:[a-z]:|~|%\\w+%)\\\\(?:${X}]*\\\\)*${X}\\s]*`, "gim");

/** In Markdown a backslash hides the character after it, and a space ends an address. Windows paths have plenty of both. */
export function readablePaths(text: string) {
  if (!text.includes("\\")) return text;
  const linked = text.replace(/(?<=\]\()<?((?:[a-z]:|\.{0,2})\\[^\n<>()]*)>?(?=\))/gi, (_, path: string) => `<${path.replaceAll("\\", "/")}>`);
  return pictures(linked).replace(PATHS, (all, fence?: string) => (fence || all.startsWith("`") ? all : all.replace(/\\(?=[!-/:-@[-`{-~]|$)|_/g, "\\$&")));
}

const pictures = (text: string) =>
  text.includes("![") ? text.replace(/(!\[[^\]\n]*\]\()<?((?:[a-z]:|\.{0,2})\\[^\n<>]*?\.[a-z]{3,4})>?(?=\)| ")/gi, (_, start: string, path: string) => `${start}<${path.replaceAll("\\", "/")}>`) : text;

/** Where a picture in a reply is on this PC, or null when it isn't a picture here. */
export function pictureFile(src: string, cwd: string) {
  let path = src;
  try {
    path = decodeURI(src);
  } catch {
    // It has a % of its own.
  }
  path = path.replace(/^file:\/{2,3}(?=[a-z]:)/i, "").replace(/^\/(?=[a-z]:)/i, "").replaceAll("\\", "/");
  // Asking another computer for a file would tell it who's signed in here.
  if (path.startsWith("//") || (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:\//i.test(path))) return null;
  if (!TYPES[path.split(".").pop()!.toLowerCase()]) return null;
  const place = placeOf(cwd);
  if (place && /^[a-z]:\//i.test(path)) return null;
  if (place && path.startsWith("/")) return onHost(place.host, path);
  return /^[a-z]:\//i.test(path) ? path : `${cwd.replaceAll("\\", "/").replace(/\/$/, "")}/${path.replace(/^(\.?\/)+/, "")}`;
}

/** Read each time it's shown, since an agent often draws over the same file. */
export const loadPicture = async (path: string) => `data:${TYPES[path.split(".").pop()!.toLowerCase()]};base64,${await native.readUpload(path)}`;
