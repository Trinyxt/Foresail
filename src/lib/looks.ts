/** Ready-made colours for the app. Each one is a set of values in index.css, under the same name. */
export interface Look {
  id: string;
  name: string;
}

/** The first of each is what the app comes with. */
export const LOOKS: Record<"light" | "dark", Look[]> = {
  light: [{ id: "mist", name: "Mist" }, { id: "seaglass", name: "Sea glass" }, { id: "dawn", name: "Dawn" }],
  dark: [{ id: "slate", name: "Slate" }, { id: "deep", name: "Deep sea" }, { id: "black", name: "Black" }],
};

/** One that's known, even if a later version of the app picked it. */
export const lookOf = (side: "light" | "dark", id: string | undefined) => (LOOKS[side].find((l) => l.id === id) ?? LOOKS[side][0]).id;
