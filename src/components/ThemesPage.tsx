import { ArrowLeft, Check } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { contrast } from "../lib/colour";
import { addFonts, removeFont } from "../lib/fonts";
import { CODE_FONTS, copyOf, CORNERS, FONTS, freeName, LOOKS, lookOf, NAME, paint, readInstalled, readShared, shareText, varsOf, type Look, type Part, type Side } from "../lib/looks";
import { native } from "../lib/native";
import { setSettings, uid, usePick, useStore, type Theme } from "../lib/store";
import { Field, field } from "./AgentsPage";
import { Select } from "./Select";
import { Choice, Group, Row } from "./Settings";
import { Button } from "./ui";
import { FAINT, Mixer } from "./WirePicker";

/** Uses a theme from now on. It shows straight away, unless Windows decides between light and dark. */
export function pickLook(look: Look) {
  const { settings, theme } = useStore.getState();
  setSettings({ looks: { ...settings.looks, [look.side]: look.id } });
  if (theme !== "system") useStore.setState({ theme: look.side });
}

/** Keeps a new theme and uses it. It has to be on screen to be worked on, even if Windows is set to the other side. */
function addLook(look: Look) {
  setSettings({ ownLooks: [...useStore.getState().settings.ownLooks, look] });
  if (useStore.getState().dark !== (look.side === "dark")) useStore.setState({ theme: look.side });
  pickLook(look);
}

const names = () => [...LOOKS, ...useStore.getState().settings.ownLooks].map((l) => l.name);

export function ThemesPage() {
  const { theme, dark, settings } = usePick("theme", "dark", "settings");
  const [editing, setEditing] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const own = settings.ownLooks.find((l) => l.id === editing);
  if (own) return <Editor key={own.id} look={own} onDone={() => setEditing(null)} />;
  if (browsing) return <Installed onDone={() => setBrowsing(false)} />;

  const now = lookOf(dark ? "dark" : "light", settings.looks[dark ? "dark" : "light"], settings.ownLooks);
  const mine = settings.ownLooks.includes(now);
  const customise = () => {
    const copy = copyOf(now, uid(), names());
    addLook(copy);
    setEditing(copy.id);
  };
  return (
    <>
      <Row name="Light or dark">
        <Choice label="Light or dark" value={theme} options={[["system", "Same as Windows"], ["light", "Light"], ["dark", "Dark"]]} onPick={(t: Theme) => useStore.setState({ theme: t })} />
      </Row>
      <Cards side="light" />
      <Cards side="dark" />
      {pasting ? (
        <Paste onDone={() => setPasting(false)} />
      ) : (
        <div data-setting="make" className="mt-6 flex w-fit flex-wrap gap-2">
          {mine && <Button solid onClick={() => setEditing(now.id)}>Edit {now.name}</Button>}
          <Button solid={!mine} onClick={customise}>{mine ? "Make a copy" : `Customise ${now.name}`}</Button>
          <Button onClick={() => setBrowsing(true)}>From VS Code</Button>
          <Button onClick={() => setPasting(true)}>Paste a theme</Button>
        </div>
      )}
    </>
  );
}

function Cards({ side }: { side: Side }) {
  const { theme, dark, settings } = usePick("theme", "dark", "settings");
  const all = [...LOOKS, ...settings.ownLooks].filter((l) => l.side === side);
  const picked = lookOf(side, settings.looks[side], settings.ownLooks);
  const showing = dark === (side === "dark");
  const name = side === "dark" ? "Dark themes" : "Light themes";
  return (
    <section className="mt-5">
      <h4 className="mb-2.5 text-sm font-semibold">{name}{theme === "system" && <span className="ml-2 text-[13px] font-normal text-soft">While Windows is {side}</span>}</h4>
      <div role="radiogroup" aria-label={name} className="grid grid-cols-[repeat(auto-fill,minmax(80px,1fr))] gap-x-3 gap-y-4">
        {all.map((look) => (
          <label key={look.id} className="relative min-w-0 text-center text-[13px] text-soft hover:text-ink has-checked:font-medium has-checked:text-ink">
            <input type="radio" name={`look-${side}`} checked={look === picked} onChange={() => pickLook(look)} onClick={() => !showing && pickLook(look)} className="peer absolute inset-0 z-10 appearance-none" />
            <Miniature look={look} />
            <span className="pointer-events-none absolute inset-x-0 top-0 h-17 rounded-lg ring-ink peer-checked:ring-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-ink" />
            <span className="mt-1.5 block truncate" title={look.name}>{look.name}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

/** A tiny chat in the theme's own colours. */
const Miniature = ({ look }: { look: Look }) => (
  <span style={varsOf(look)} className="block h-17 overflow-hidden rounded-lg bg-ground p-2 ring-1 ring-line ring-inset">
    <svg viewBox="0 0 76 48" aria-hidden className="size-full">
      <path d="M6 48V9q0-4 4-4h4" fill="none" stroke="#f0561d" strokeWidth="2" strokeLinecap="round" />
      <rect x="18" width="40" height="11" rx="3" className="fill-raised" />
      <path d="M23 5.5h22" strokeWidth="2.5" strokeLinecap="round" className="stroke-ink" />
      <path d="M18 19h50M18 26h34" strokeWidth="2.5" strokeLinecap="round" className="stroke-soft" />
      <rect x="18" y="35" width="58" height="13" rx="3" className="fill-raised" />
      <rect x="64" y="37.5" width="9" height="8" rx="2" className="fill-accent" />
    </svg>
  </span>
);

function Back({ onClick }: { onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return <button ref={button} type="button" aria-label="Back to all themes" title="Back to all themes" onClick={onClick} className="grid size-10 shrink-0 place-items-center rounded-lg text-soft hover:bg-ink/8 hover:text-ink"><ArrowLeft size={18} /></button>;
}

/** The themes in VS Code and editors like it, to pick from. */
function Installed({ onDone }: { onDone: () => void }) {
  const [looks, setLooks] = useState<Look[]>([]);
  const [busy, setBusy] = useState(true);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let here = true;
    (async () => {
      const found = await native.editorThemes();
      // A few at a time, so the first ones show straight away.
      for (let i = 0; here && i < found.length; i += 12) {
        const some = found.slice(i, i + 12);
        const texts = await native.editorThemesRead(some.map((t) => t.path));
        const read = some.flatMap((t, n) => {
          try {
            return [readInstalled(texts[n], t.name, t.dark, uid())];
          } catch {
            // One without colours of its own has nothing to show.
            return [];
          }
        });
        if (here) setLooks((all) => [...all, ...read]);
      }
    })().catch((e) => console.error("Couldn't look for VS Code's themes", e)).finally(() => here && setBusy(false));
    return () => void (here = false);
  }, []);
  const pick = (look: Look) => {
    // Picked before, so it's there already.
    const same = useStore.getState().settings.ownLooks.find((l) => l.name === look.name && l.side === look.side && l.ground === look.ground);
    if (same) pickLook(same);
    else addLook({ ...look, name: freeName(look.name, names()) });
    onDone();
  };
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = looks.filter((l) => words.every((w) => l.name.toLowerCase().includes(w)));
  return (
    <>
      <div className="flex items-center gap-3">
        <Back onClick={onDone} />
        <h4 className="flex-1 text-sm font-semibold">Themes in VS Code</h4>
        {looks.length > 12 && <div className="w-52"><input type="search" aria-label="Search these themes" placeholder="Search" className={field} value={query} onChange={(e) => setQuery(e.target.value)} /></div>}
      </div>
      {(["light", "dark"] as const).map((side) => {
        const some = shown.filter((l) => l.side === side);
        return some.length > 0 && (
          <section key={side} className="mt-5">
            <h5 className="mb-2.5 text-[13px] text-soft">{side === "dark" ? "Dark" : "Light"}</h5>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(80px,1fr))] gap-x-3 gap-y-4">
              {some.map((look) => (
                <li key={look.id} className="min-w-0">
                  <button type="button" onClick={() => pick(look)} title={look.name} className="block w-full rounded-lg text-center text-[13px] text-soft hover:text-ink">
                    <Miniature look={look} />
                    <span className="mt-1.5 line-clamp-2 leading-snug">{look.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p role="status" className="mt-5 text-sm text-soft">
        {busy ? "Looking for themes" : !looks.length ? "None found. Foresail looks in VS Code, VSCodium, Cursor and Windsurf on this PC." : !shown.length ? "No theme is called that." : ""}
      </p>
    </>
  );
}

function Paste({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="mt-6 space-y-4 rounded-xl bg-ground/60 p-5 ring-1 ring-line ring-inset"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          addLook(readShared(text, uid(), names()));
          onDone();
        } catch (e) {
          setError((e as Error).message);
        }
      }}
    >
      <Field label="Theme" hint="The text someone copied from Foresail, or everything in a VS Code theme file.">
        <textarea autoFocus rows={5} spellCheck={false} aria-invalid={!!error} className={`${field} h-auto resize-none py-2.5 font-mono text-[13px] leading-relaxed`} value={text} onChange={(e) => (setText(e.target.value), setError(""))} />
      </Field>
      {error && <p role="alert" className="text-sm text-cut">{error}</p>}
      <div className="flex gap-2">
        <Button solid type="submit" disabled={!text.trim()}>Add theme</Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

const MAIN: [Part, string, string][] = [["ground", "Background", "Panels, fields and lines follow it"], ["ink", "Text", "Quiet text follows it"], ["accent", "Accent", "Buttons, switches and what needs you"]];
const FINE: [Part, string, string][] = [["raised", "Panels", "The message box, menus and windows"], ["sunk", "Code", "Code blocks and picked rows"], ["line", "Lines", "Borders and dividers"], ["soft", "Quiet text", "Hints and details"], ["add", "Added", "New lines in changes"], ["cut", "Removed", "Old lines in changes, and problems"]];
const choices = (list: Record<string, [string, ...unknown[]]>) => Object.entries(list).map(([value, [name]]) => ({ value, name }));

/** The fonts of a theme: ones in the app, ones that were added, and any on this PC. */
function Fonts({ look, change }: { look: Look; change: (d: Partial<Look>) => void }) {
  const added = useStore((s) => s.fonts);
  const [installed, setInstalled] = useState<{ name: string; fixed: boolean }[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void native.fontsInstalled().then(setInstalled, (e) => console.error("Couldn't list the fonts on this PC", e)), []);
  const pick = (list: typeof FONTS, value = "", code = false) => {
    const names = new Set(Object.values(list).map(([name]) => name));
    const all = [
      ...choices(list).map((c) => ({ ...c, group: "In Foresail" })),
      ...added.map(({ name }) => ({ value: name, name, group: "Added by you" })),
      ...(installed ?? []).filter((f) => (f.fixed || !code) && !names.has(f.name) && !added.some((a) => a.name === f.name)).map(({ name }) => ({ value: name, name, group: "On this PC" })),
    ];
    // Someone else's theme can ask for one that isn't here. A font with uneven letters still counts as here.
    const known = all.some((c) => c.value === value);
    const missing = !known && !!installed && !installed.some((f) => f.name === value);
    return { value, missing, choices: known ? all : [...all, { value, name: value, group: missing ? "Not on this PC" : "On this PC" }] };
  };
  const text = pick(FONTS, look.font);
  const code = pick(CODE_FONTS, look.code, true);
  const add = async () => {
    setError("");
    try {
      const name = await addFonts();
      // Names that end like this are for code more often than not.
      if (name) change(/\b(mono|code)\b/i.test(name) ? { code: name } : { font: name });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      <Row name="Font" hint={text.missing ? `${text.value} isn't on this PC, so you see Host Grotesk.` : undefined}><Select className="w-52" label="Font" value={text.value} choices={text.choices} onPick={(font) => change({ font: font || undefined })} /></Row>
      <Row name="Code font" hint={code.missing ? `${code.value} isn't on this PC, so you see Commit Mono.` : "For the terminal too"}><Select className="w-52" label="Code font" value={code.value} choices={code.choices} onPick={(code) => change({ code: code || undefined })} /></Row>
      <Row name="Your own fonts" hint="Pick a font file, and its bold and italic ones with it if you have them. Only Foresail gets it."><Button onClick={add}>Add a font</Button></Row>
      {error && <p role="alert" className="mb-2 text-[13px] text-cut">{error}</p>}
      {added.length > 0 && (
        <ul aria-label="Fonts you added" className="mb-2 rounded-lg bg-sunk px-3 py-1">
          {added.map((f) => (
            <li key={f.name} className="flex min-h-10 items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate" style={{ fontFamily: `"${f.name}"` }}>{f.name}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => removeFont(f).catch((e) => setError(String(e)))} className="h-8 rounded-md px-2.5 text-[13px] font-medium text-soft hover:bg-ink/8 hover:text-ink">Remove</button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Changes show in the whole app as they're made, and are kept without a Save button like the other settings. */
function Editor({ look, onDone }: { look: Look; onDone: () => void }) {
  const agents = useStore((s) => s.agents);
  const [start] = useState(look);
  const [open, setOpen] = useState<Part | null>("ground");
  const [name, setName] = useState(look.name);
  const [copied, setCopied] = useState(false);
  const save = (next: Look) => {
    // What was copied isn't this any more.
    setCopied(false);
    setSettings({ ownLooks: useStore.getState().settings.ownLooks.map((l) => (l.id === look.id ? next : l)) });
  };
  const change = (d: Partial<Look>) => save({ ...look, ...d });

  const { colours } = paint(look);
  const firmer = (["ink", "soft", "add", "cut", "accent", "raised", "sunk"] as const).filter((p) => look[p] && look[p] !== colours[p]);
  const lost = agents.filter((a) => contrast(a.color, colours.ground) < FAINT).map((a) => a.name);
  const rows = (parts: [Part, string, string][]) =>
    parts.map(([part, label, hint]) => {
      const set = look[part];
      const auto = part !== "ground" && part !== "ink";
      return (
        <div key={part}>
          <button type="button" aria-expanded={open === part} onClick={() => setOpen(open === part ? null : part)} className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-ink/5">
            <span className="size-7 shrink-0 rounded-md ring-1 ring-ink/20 ring-inset" style={{ background: set ?? colours[part] }} />
            <span className="min-w-0 flex-1">
              <span className="block">{label}</span>
              <span className="block text-[13px] leading-snug text-soft">{hint}</span>
            </span>
            <span className="text-[13px] text-soft">{set ? <span className="font-mono">{set}</span> : "Automatic"}</span>
          </button>
          {open === part && (
            <div className="mt-1 mb-3 ml-10 max-w-[340px]">
              <Mixer value={set ?? colours[part]} onPick={(hex) => change({ [part]: hex })} />
              {auto && set && <Button className="mt-3" onClick={() => change({ [part]: undefined })}>Back to automatic</Button>}
            </div>
          )}
        </div>
      );
    });
  return (
    <>
      <div className="mb-5 flex items-end gap-3">
        <Back onClick={onDone} />
        <div className="min-w-0 flex-1">
          <input
            aria-label="Name"
            maxLength={NAME}
            className={field}
            value={name}
            onChange={(e) => (setName(e.target.value), e.target.value.trim() && change({ name: e.target.value.trim() }))}
            onBlur={() => setName(look.name)}
          />
        </div>
        <Button className="h-10" onClick={() => navigator.clipboard.writeText(shareText(look)).then(() => setCopied(true))}>
          {copied ? <span className="flex items-center gap-1.5"><Check size={15} weight="bold" /> Copied</span> : "Copy to share"}
        </Button>
      </div>
      <Group title="Colours">{rows(MAIN)}</Group>
      {(firmer.length > 0 || lost.length > 0) && (
        <div role="status" className="mb-4 space-y-1 rounded-lg bg-sunk px-3 py-2.5 text-[13px] leading-snug">
          {firmer.length > 0 && <p>{[...MAIN, ...FINE].filter(([p]) => (firmer as Part[]).includes(p)).map(([, n]) => n).join(", ")} {firmer.length > 1 ? "are" : "is"} shown a little differently than you picked, so everything can still be read.</p>}
          {lost.length > 0 && <p>You can hardly see the wire for {new Intl.ListFormat("en-GB").format(lost)} on this background. Change its colour under Agents.</p>}
        </div>
      )}
      <Group title="More colours">{rows(FINE)}</Group>
      <Group title="Shape and text">
        <Fonts look={look} change={change} />
        <Row name="Corners"><Choice label="Corners" value={look.corners ?? ""} options={choices(CORNERS).map((c) => [c.value, c.name])} onPick={(corners) => change({ corners: corners || undefined })} /></Row>
      </Group>
      <div className="flex gap-2 border-t border-line pt-4">
        <Button solid onClick={onDone}>Done</Button>
        <Button disabled={shareText(look) === shareText(start)} onClick={() => (save(start), setName(start.name))}>Undo changes</Button>
        <Button className="ml-auto text-cut!" onClick={() => (setSettings({ ownLooks: useStore.getState().settings.ownLooks.filter((l) => l.id !== look.id) }), onDone())}>Remove</Button>
      </div>
    </>
  );
}
