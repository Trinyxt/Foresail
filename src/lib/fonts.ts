import { native } from "./native";
import { useStore } from "./store";

/** A font someone added, and the files it's made of. */
export interface OwnFont {
  name: string;
  files: string[];
}

const read = new Map<string, ArrayBuffer>();

/** Where a part of a font file starts. Web fonts are packed, so theirs can't be looked into. */
function partAt(data: ArrayBuffer, part: string) {
  const view = new DataView(data);
  const tag = (at: number) => String.fromCharCode(...new Uint8Array(data, at, 4));
  if (data.byteLength < 12 || /^wOF/.test(tag(0))) return null;
  for (let i = 0; i < view.getUint16(4) && 28 + i * 16 <= data.byteLength; i++) if (tag(12 + i * 16) === part) return view.getUint32(20 + i * 16);
  return null;
}

/** The font's own name, and the name of its weight and slant. */
function namesIn(data: ArrayBuffer): [string, string] | null {
  try {
    const at = partAt(data, "name");
    if (at === null) return null;
    const view = new DataView(data);
    const names = new Map<number, string>();
    for (let i = 0; i < view.getUint16(at + 2); i++) {
      const [system, , language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((o) => view.getUint16(at + 6 + i * 12 + o));
      // As Windows reads them, and in English where there's a choice.
      if (system === 3 && [1, 2, 16, 17].includes(id) && (language === 0x409 || !names.has(id))) names.set(id, new TextDecoder("utf-16be").decode(new Uint8Array(data, at + view.getUint16(at + 4) + offset, length)));
    }
    const name = (names.get(16) ?? names.get(1))?.replace(/[^\p{L}\p{N} ._&+()-]/gu, "").trim().slice(0, 60);
    return name ? [name, (names.get(16) ? names.get(17) : undefined) ?? names.get(2) ?? ""] : null;
  } catch {
    return null;
  }
}

const WEIGHTS: [RegExp, number][] = [
  [/(extra|ultra) ?light$/i, 200], [/(semi|demi) ?bold$/i, 600], [/(extra|ultra) ?bold$/i, 800], [/(thin|hairline)$/i, 100], [/light$/i, 300], [/medium$/i, 500], [/bold$/i, 700], [/(black|heavy)$/i, 900], [/(regular|normal|book|roman)$/i, 400],
];

/** What a font file is, going by what it says inside, or else by its own name. "FiraCode-BoldItalic.ttf" is part of Fira Code. */
export function faceOf(file: string, data?: ArrayBuffer) {
  const said = data && namesIn(data);
  let name = said ? said.join(" ").replace(/ +/g, " ").trim() : file.replace(/\.\w+$/, "").replace(/[-_ ]*(variable ?font)?[-_ ]*((wght|wdth|opsz|ital|slnt)[-_ ]*)+$/i, "").replace(/[-_ ]+/g, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").trim();
  let style = "normal";
  let weight = 400;
  const without = (part: RegExp) => {
    const rest = name.replace(part, "").trim();
    // A font can be called just "Black".
    if (rest === name || !rest) return false;
    name = rest;
    return true;
  };
  if (without(/(italic|oblique)$/i)) style = "italic";
  for (const [part, w] of WEIGHTS)
    if (without(part)) {
      weight = w;
      break;
    }
  return { name, weight, style };
}

/** The files as fonts, with the ones that belong together in one. */
export function familiesOf(files: string[]): OwnFont[] {
  const all = new Map<string, string[]>();
  for (const f of files) {
    const { name } = faceOf(f, read.get(f));
    all.set(name, [...(all.get(name) ?? []), f]);
  }
  return [...all].map(([name, files]) => ({ name, files }));
}

/** What each window has. Fonts belong to a page, so a chat in its own window needs them too. */
const worn = new WeakMap<Document, Map<string, FontFace>>();

/** Gives a window the added fonts. */
export function dressFonts(page: Document) {
  const has = worn.get(page) ?? new Map<string, FontFace>();
  worn.set(page, has);
  const files = useStore.getState().fonts.flatMap((f) => f.files);
  for (const [file, face] of has) if (!files.includes(file)) (page.fonts.delete(face), has.delete(file));
  for (const file of files) {
    const data = read.get(file);
    if (!data || has.has(file)) continue;
    const { name, weight, style } = faceOf(file, data);
    const face = new (page.defaultView as unknown as typeof globalThis).FontFace(name, data, { style, weight: partAt(data, "fvar") !== null ? "100 900" : `${weight}` });
    page.fonts.add(face);
    has.set(file, face);
  }
}

async function use(files: string[]) {
  for (const file of files)
    if (!read.has(file))
      try {
        read.set(file, await native.fontRead(file));
      } catch (e) {
        console.error(`Couldn't read the font ${file}`, e);
      }
  useStore.setState({ fonts: familiesOf(files) });
  dressFonts(document);
}

/** Loads the fonts that were added before. */
export const loadFonts = () => native.fontsAdded().then(use).catch((e) => console.error("Couldn't load the added fonts", e));

/** Asks for font files and adds them. Gives back the font's name, or null if none was picked. */
export async function addFonts() {
  const paths = await native.pickFonts();
  let name: string | null = null;
  for (const path of paths) {
    const file = await native.fontAdd(path);
    read.delete(file);
    const data = await native.fontRead(file);
    try {
      // It can start like a font and be broken further on.
      await new FontFace("trying it", data).load();
    } catch {
      await native.fontRemove(file);
      await use(await native.fontsAdded());
      throw new Error(`${file} is broken, or a kind of font that doesn't work here.`);
    }
    name ??= faceOf(file, data).name;
  }
  // One that was added again may have changed.
  useStore.setState({ fonts: [] });
  dressFonts(document);
  await use(await native.fontsAdded());
  return name;
}

export async function removeFont(font: OwnFont) {
  for (const file of font.files) {
    await native.fontRemove(file);
    read.delete(file);
  }
  await use(await native.fontsAdded());
}
