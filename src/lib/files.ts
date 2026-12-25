import { native } from "./native";
import type { Attachment } from "./types";

/** What agents accept as it is. Anything else that's a picture is converted first. */
const SENDABLE = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif" };
const MAX_SIDE = 2000;
const MAX_BYTES = 3_500_000;

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Shrinks big pictures and converts unusual ones, then keeps a copy that outlives the original. */
async function keepImage(blob: Blob, name: string, source?: string): Promise<Attachment> {
  const picture = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  let kept = blob;
  if (scale < 1 || blob.size > MAX_BYTES || !SENDABLE.includes(blob.type)) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "#fff";
    draw.fillRect(0, 0, canvas.width, canvas.height);
    draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const save = (type: string) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't convert the image."))), type, 0.9));
    // Screenshots stay sharp as PNG; photos would be far too big that way.
    kept = await save("image/png");
    if (kept.size > MAX_BYTES) kept = await save("image/jpeg");
  }
  picture.close();
  const base = name.replace(/\.[^.]*$/, "") || "image";
  const path = await native.saveUpload(`${base}.${kept.type.split("/")[1]}`, await toBase64(kept));
  return { name, path, image: kept.type, source };
}

/** Files that already have a place on disk are used from there; only pictures are copied. */
export async function attachPath(path: string): Promise<Attachment> {
  const type = TYPES[path.split(".").pop()!.toLowerCase()];
  if (type) {
    try {
      const bytes = Uint8Array.from(atob(await native.readUpload(path)), (c) => c.charCodeAt(0));
      return await keepImage(new Blob([bytes], { type }), nameOf(path), path);
    } catch {
      // Not a picture after all, or too big to load. The agent can still open it itself.
    }
  }
  return { name: nameOf(path), path };
}

/** Something pasted, which has no place on disk yet. */
export async function attachFile(file: File): Promise<Attachment> {
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") {
    try {
      return await keepImage(file, file.name);
    } catch {
      // Kept as an ordinary file below.
    }
  }
  return { name: file.name, path: await native.saveUpload(file.name, await toBase64(file)) };
}

const loaded = new Map<string, Promise<string>>();
export function imageUrl(file: Attachment) {
  if (!loaded.has(file.path)) loaded.set(file.path, native.readUpload(file.path).then((data) => `data:${file.image};base64,${data}`));
  return loaded.get(file.path)!;
}
export function forgetImages(paths: string[]) {
  paths.forEach((p) => loaded.delete(p));
}
