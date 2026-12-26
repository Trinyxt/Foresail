import { go, useStore } from "./store";

const { getState: get, setState: set } = useStore;

/** Where a range picked with Shift starts. */
let anchor = "";

/** Starts choosing chats in the sidebar, with these already chosen. */
export function startSelecting(ids: string[] = []) {
  anchor = ids.at(-1) ?? "";
  set({ selecting: ids, sidebar: true, renaming: null });
}

export const stopSelecting = () => set({ selecting: null });

/** Chooses all of these, or none of them when they already are. */
export function toggleAll(ids: string[]) {
  const now = get().selecting ?? [];
  const on = ids.every((id) => now.includes(id));
  set({ selecting: on ? now.filter((id) => !ids.includes(id)) : [...new Set([...now, ...ids])] });
}

/** A click on a chat in the sidebar. `order` is every chat showing there, from the top. */
export function clickChat(id: string, keys: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, order: () => string[]) {
  const { selecting, view } = get();
  if (keys.shiftKey) {
    const all = order();
    const from = all.indexOf(selecting ? anchor : view.page === "thread" ? view.id : "");
    const to = all.indexOf(id);
    const range = from < 0 ? [id] : all.slice(Math.min(from, to), Math.max(from, to) + 1);
    set({ selecting: [...new Set([...(selecting ?? []), ...range])] });
    if (from < 0) anchor = id;
    else if (!selecting) anchor = all[from];
  } else if (selecting) {
    anchor = id;
    toggleAll([id]);
  } else if (keys.ctrlKey || keys.metaKey) startSelecting([id]);
  else go({ page: "thread", id });
}
