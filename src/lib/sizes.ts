/** How many tokens each model holds, for services that don't say so in their own list. */
import { native } from "./native";
import type { Catalog } from "./types";

/** What a name comes down to, however a service writes it: "z-ai/GLM-5.3" and "glm-5-3" are the same model. */
const plain = (id: string) => id.toLowerCase().split("/").pop()!.replace(/[^a-z0-9]/g, "");

/** A smaller model with the same name in front can hold less, so these are never left out. */
const SIZES = /^(mini|nano|micro|tiny|small|lite|light|flash|air|turbo|spark)$/i;

/** Finds a model in the list. A service's own ending, such as "-fast" or a date, doesn't matter. */
export function sizeOf(id: string, sizes: Map<string, number>) {
  const parts = id.split("/").pop()!.replace(/:.*$/, "").split("-");
  while (parts.length) {
    const size = sizes.get(plain(parts.join("-")));
    if (size) return size;
    // Without its number, it could be any version.
    const last = parts.pop()!;
    if (!/\d/.test(parts.join("")) || SIZES.test(last) || !/^([a-z]+|\d{4,})$/i.test(last)) return;
  }
}

export function readSizes(list: [string, number][]) {
  const sizes = new Map<string, number>();
  for (const [id, size] of list) {
    // "model:free" and the like can hold less than the model itself.
    if (id.includes(":") || !(size > 0)) continue;
    const key = plain(id);
    sizes.set(key, Math.min(size, sizes.get(key) ?? Infinity));
  }
  return sizes;
}

const DAY = 86_400_000;
let list: { at: number; sizes: Promise<Map<string, number>> } | undefined;

/** Fills in the sizes a service left out. Without a connection, the ones from before stay. */
export async function withSizes(catalog: Catalog, before?: Catalog): Promise<Catalog> {
  if (catalog.models.every((m) => m.room)) return catalog;
  if (!list || Date.now() - list.at > DAY) {
    const mine = (list = { at: Date.now(), sizes: native.modelSizes().then((l) => readSizes(l ?? [])) });
    mine.sizes.catch(() => list === mine && (list = undefined));
  }
  const sizes = await list.sizes.catch(() => new Map<string, number>());
  return { ...catalog, models: catalog.models.map((m) => (m.room ? m : { ...m, room: sizeOf(m.id, sizes) ?? before?.models.find((b) => b.id === m.id)?.room })) };
}
