import { contrast, mix, reach, readHex } from "./colour";

/** The parts of the app a theme gives a colour. */
export const PARTS = ["ground", "raised", "sunk", "line", "ink", "soft", "accent", "add", "cut"] as const;
export type Part = (typeof PARTS)[number];

/** A theme. It only needs a background and a text colour. Whatever else is missing is worked out from those. */
export interface Look extends Partial<Record<Part, string>> {
  id: string;
  name: string;
  /** Whether it's one to pick for light or for dark. */
  side: Side;
  ground: string;
  ink: string;
  font?: string;
  code?: string;
  corners?: string;
}
export type Side = "light" | "dark";

/** Ready-made themes. The first for each side is what the app comes with, and is in index.css too, for before the app has started. */
export const LOOKS: Look[] = [
  { id: "mist", side: "light", name: "Mist", ground: "#dce0e1", raised: "#eef1f1", sunk: "#d0d5d6", line: "#bfc6c8", ink: "#14181a", soft: "#4c565a", add: "#0b6b40", cut: "#ac2818" },
  { id: "seaglass", side: "light", name: "Sea glass", ground: "#cfe2dc", raised: "#e9f4f0", sunk: "#c1d7d0", line: "#a9c4bb", ink: "#0d1f1b", soft: "#3d5650", add: "#0a6239", cut: "#a8281a" },
  { id: "dawn", side: "light", name: "Dawn", ground: "#ebdce2", raised: "#f8eff2", sunk: "#e0ced6", line: "#ceb7c1", ink: "#25141c", soft: "#644f59", add: "#0b6b40", cut: "#ad2618" },
  { id: "chart", side: "light", name: "Sea chart", ground: "#d3e4f0", ink: "#10243a", accent: "#a3195b" },
  { id: "daylight", side: "light", name: "Daylight", ground: "#ffffff", raised: "#ffffff", sunk: "#efefef", line: "#8c8c8c", ink: "#000000", soft: "#333333", accent: "#0040c9", add: "#00562f", cut: "#9c1206" },
  { id: "slate", side: "dark", name: "Slate", ground: "#1d2224", raised: "#2a3033", sunk: "#161a1c", line: "#3c4548", ink: "#eceff0", soft: "#a3aeb2", add: "#5cc795", cut: "#ff8d78" },
  { id: "deep", side: "dark", name: "Deep sea", ground: "#0f1b33", raised: "#1a2947", sunk: "#0a1326", line: "#2f4269", ink: "#e9effb", soft: "#9fb0d0", add: "#5fd0a0", cut: "#ff9280" },
  { id: "black", side: "dark", name: "Black", ground: "#000000", raised: "#171a1b", sunk: "#0d0f10", line: "#343a3d", ink: "#f2f4f5", soft: "#a1abaf", add: "#5cc795", cut: "#ff8d78" },
  { id: "kelp", side: "dark", name: "Kelp", ground: "#16241d", ink: "#e6f0e4", accent: "#a8c66c" },
  { id: "dusk", side: "dark", name: "Dusk", ground: "#291d35", ink: "#f3eaf4", accent: "#ff9d7a" },
  { id: "beacon", side: "dark", name: "Beacon", ground: "#000000", raised: "#0c0c0c", sunk: "#000000", line: "#7a7a7a", ink: "#ffffff", soft: "#d6d6d6", accent: "#ffd400", add: "#6cf0aa", cut: "#ffa090" },
];

/** Fonts that are in the app or come with Windows, so a theme looks the same for whoever it's shared with. */
export const FONTS: Record<string, [name: string, css: string]> = {
  "": ["Host Grotesk", ""],
  jetbrains: ["JetBrains Mono", '"JetBrains Mono Variable", monospace'],
  segoe: ["Segoe UI", '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'],
  verdana: ["Verdana", "Verdana, sans-serif"],
  georgia: ["Georgia", "Georgia, serif"],
  comic: ["Comic Sans", '"Comic Sans MS", cursive'],
};
export const CODE_FONTS: Record<string, [name: string, css: string]> = {
  "": ["Commit Mono", ""],
  jetbrains: ["JetBrains Mono", '"JetBrains Mono Variable", monospace'],
  cascadia: ["Cascadia Mono", '"Cascadia Mono", "Commit Mono", monospace'],
  consolas: ["Consolas", "Consolas, monospace"],
  courier: ["Courier New", '"Courier New", monospace'],
};
/** Any other font goes by its own name. It has to look like a name, since it can come from someone else's theme. */
const isName = (font: string) => /^[\p{L}\p{N}][\p{L}\p{N} ._&+()-]{0,63}$/u.test(font);
function fontCss(list: typeof FONTS, font: string | undefined, spare: string) {
  if (!font) return "";
  return Object.hasOwn(list, font) ? list[font][1] : isName(font) ? `"${font}", ${spare}` : "";
}

const RADII: Record<string, number> = { sm: 4, md: 6, lg: 8, xl: 12, "2xl": 16 };
export const CORNERS: Record<string, [name: string, size: number]> = { square: ["Square", 0.25], "": ["Normal", 1], round: ["Round", 1.6] };

/** The one picked for a side. It may have been removed since, or come from a later version of the app. */
export const lookOf = (side: Side, id: string | undefined, own: Look[] = []) => {
  const all = [...LOOKS, ...own].filter((l) => l.side === side);
  return all.find((l) => l.id === id) ?? all[0];
};

/** Text is never fainter than this against what's behind it. */
const READABLE = 4.5;

/** Every colour of a theme. Whatever was picked, text stays readable, so nobody gets stuck in a theme they can't see their way out of. */
export function paint(look: Look) {
  const { ground } = look;
  const ink = reach(look.ink, [ground], READABLE, contrast(ground, "#ffffff") > contrast(ground, "#000000") ? "#ffffff" : "#000000");
  const dark = contrast(ink, "#000000") > contrast(ground, "#000000");
  const behind = (color: string) => reach(color, [ink], READABLE, ground);
  const raised = behind(look.raised ?? (dark ? mix(ground, ink, 0.075) : mix(ground, "#ffffff", 0.5)));
  const sunk = behind(look.sunk ?? (dark ? mix(ground, "#000000", 0.22) : mix(ground, ink, 0.06)));
  const backs = [ground, raised, sunk];
  const soft = reach(look.soft ?? mix(ink, ground, dark ? 0.35 : 0.28), backs, READABLE, ink);
  const accent = look.accent ? reach(look.accent, [ground, raised], 1.8, ink) : ink;
  const over = [ground, ink, "#ffffff", "#000000"];
  return {
    dark,
    colours: {
      ground, raised, sunk, ink, soft, accent,
      line: look.line ?? mix(ground, ink, 0.15),
      add: reach(look.add ?? (dark ? "#5cc795" : "#0b6b40"), [raised], READABLE, ink),
      cut: reach(look.cut ?? (dark ? "#ff8d78" : "#ac2818"), backs, READABLE, ink),
      "on-accent": over.find((c) => contrast(c, accent) >= READABLE) ?? "#000000",
    },
  };
}

/** What a theme sets on the page, or on a picture of itself. */
export function varsOf(look: Look) {
  const size = CORNERS[look.corners ?? ""]?.[1] ?? 1;
  return {
    ...Object.fromEntries(Object.entries(paint(look).colours).map(([part, color]) => [`--${part}`, color])),
    "--sans": fontCss(FONTS, look.font, '"Host Grotesk Variable", system-ui, sans-serif'),
    "--code": fontCss(CODE_FONTS, look.code, '"Commit Mono", ui-monospace, monospace'),
    ...Object.fromEntries(Object.entries(RADII).map(([name, px]) => [`--radius-${name}`, size === 1 ? "" : `${px * size}px`])),
  } as Record<string, string>;
}

/** Dresses the whole page in a theme. An empty value goes back to what's in index.css. */
export function wear(look: Look, root: HTMLElement) {
  root.dataset.theme = paint(look).dark ? "dark" : "light";
  for (const [name, value] of Object.entries(varsOf(look))) value ? root.style.setProperty(name, value) : root.style.removeProperty(name);
}

/** A theme to change, starting from another. Only what someone picked comes along, so the rest follows a new background. */
export function copyOf(look: Look, id: string, taken: string[]): Look {
  const ready = LOOKS.includes(look);
  const { ground, ink, accent } = look;
  return { ...(ready ? { ground, ink, ...(accent && { accent }) } : look), id, side: look.side, name: freeName(`My ${look.name.replace(/^My /, "")}`, taken) };
}

export function freeName(name: string, taken: string[]) {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let free = name;
  for (let n = 2; used.has(free.toLowerCase()); n++) free = `${name} ${n}`;
  return free;
}

/** A theme as text, to send to someone. */
export const shareText = ({ id: _, side: __, ...look }: Look) => JSON.stringify({ foresail: "theme", ...look });

/** VS Code's names for the same things. */
const THEIRS: [Part, ...string[]][] = [
  ["ground", "editor.background"], ["ink", "editor.foreground", "foreground"], ["raised", "editorWidget.background", "sideBar.background"], ["sunk", "input.background"],
  ["soft", "descriptionForeground"], ["accent", "button.background", "activityBarBadge.background", "focusBorder"],
  ["add", "gitDecoration.addedResourceForeground"], ["cut", "errorForeground", "gitDecoration.deletedResourceForeground"],
];

/** Reads a theme someone pasted: one from here, or a VS Code theme file. */
export const readShared = (text: string, id: string, taken: string[]) => lookFrom(parse(text), id, taken);

/** A theme that's installed in VS Code, with the files it builds on after it. */
export function readInstalled(texts: string[], name: string, dark: boolean, id: string): Look {
  const all = texts.map(parse);
  const list = (t: Record<string, unknown>) => (Array.isArray(t.tokenColors) ? t.tokenColors : []);
  const colors = Object.assign({}, ...all.map((t) => t.colors).reverse());
  return { ...lookFrom({ name, type: dark ? "dark" : "light", colors, tokenColors: all.flatMap(list) }, id, []), side: dark ? "dark" : "light" };
}

function parse(text: string): Record<string, unknown> {
  // There may be a message or a code block around it.
  const body = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    // VS Code's files may have comments and commas at the end of lists.
    const bare = body.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[^]*?\*\//g, "$1").replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, "$1");
    return JSON.parse(bare);
  } catch {
    throw new Error("That isn't a theme. Copy the whole text, from { to }.");
  }
}

/** It only ever takes colours, a name, fonts by name and known choices from what it's given. */
function lookFrom(found: Record<string, unknown>, id: string, taken: string[]): Look {
  const color = (value: unknown) => (typeof value === "string" && /^#[0-9a-f]{6}[0-9a-f]{2}$/i.test(value.trim()) ? value.trim().slice(0, 7).toLowerCase() : typeof value === "string" ? readHex(value) : null);
  const theirs = found.colors && typeof found.colors === "object" ? (found.colors as Record<string, unknown>) : null;
  const colours: Partial<Record<Part, string>> = {};
  for (const [part, ...names] of theirs ? THEIRS : PARTS.map((p) => [p, p] as [Part, string])) {
    const hex = names.map((n) => color((theirs ?? found)[n])).find(Boolean);
    if (hex) colours[part] = hex;
  }
  if (theirs || found.tokenColors || found.include) {
    // What VS Code itself fills in when a theme leaves it out.
    const rule = Array.isArray(found.tokenColors) ? found.tokenColors.find((t) => t && !t.scope && t.settings)?.settings : undefined;
    colours.ground ??= color(rule?.background) ?? undefined;
    colours.ink ??= color(rule?.foreground) ?? undefined;
    const kind = `${found.type ?? ""} ${found.name ?? ""} ${found.include ?? ""}`;
    const light = colours.ground ? contrast(colours.ground, "#000000") > contrast(colours.ground, "#ffffff") : colours.ink ? contrast(colours.ink, "#ffffff") > contrast(colours.ink, "#000000") : /light/i.test(kind) ? true : /dark|hc/i.test(kind) ? false : null;
    if (light !== null) {
      colours.ground ??= light ? "#ffffff" : "#1e1e1e";
      colours.ink ??= light ? "#333333" : "#d4d4d4";
    }
  }
  const { ground, ink } = colours;
  if (!ground || !ink) throw new Error("That theme has no background or text colour, so it can't be used here.");
  const known = (value: unknown, list: object) => (typeof value === "string" && value && Object.hasOwn(list, value) ? value : undefined);
  const font = (value: unknown) => (typeof value === "string" && isName(value) ? value : undefined);
  const name = typeof found.name === "string" ? found.name.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, NAME) : "";
  const look: Look = { ...colours, ground, ink, id, side: "light", name: freeName(name || "Shared theme", taken), font: font(found.font), code: font(found.code), corners: known(found.corners, CORNERS) };
  return { ...look, side: paint(look).dark ? "dark" : "light" };
}

/** The longest name. */
export const NAME = 40;
