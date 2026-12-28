import { native } from "./native";
import { onHost, placeOf } from "./places";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon" };

/** In Markdown a backslash hides the character after it, and a space ends an address. Windows paths have plenty of both. */
export const readablePaths = (text: string) =>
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
