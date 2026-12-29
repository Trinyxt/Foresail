import { Check, FileZip, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { importChats, imported, type DesktopChat, type ExportChat, type ExportFrom, type ImportFrom } from "../lib/importer";
import { native } from "../lib/native";
import { useHeads } from "../lib/store";
import { Choice } from "./Settings";
import { ago, Button } from "./ui";

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

type App = "claude" | "gpt" | "agy" | "droid";
interface Here { from: ImportFrom; kind: string; none: string }
interface Sent { from: ExportFrom; kind: string; why: string; steps: string[] }

const APPS: Record<App, { name: string; here: Here; sent?: Sent }> = {
  claude: {
    name: "Claude",
    here: { from: "claude", kind: "Code chats", none: "No Claude Desktop code chats on this computer." },
    sent: {
      from: "claude",
      kind: "Regular chats",
      why: "These are kept on claude.ai, so Claude has to send you a copy first.",
      steps: ["In Claude, open Settings, then Privacy, and export your data.", "Wait for the email and download the ZIP. The link stops working after a day.", "Choose that ZIP here. You don't need to unpack it."],
    },
  },
  gpt: {
    name: "Codex and ChatGPT",
    here: { from: "codex", kind: "Codex chats", none: "No Codex chats on this computer." },
    sent: {
      from: "chatgpt",
      kind: "ChatGPT chats",
      why: "These are kept on chatgpt.com, so ChatGPT has to send you a copy first.",
      steps: ["In ChatGPT, open Settings, then Data controls, and export your data.", "Wait for the email and download the ZIP. The link stops working after a day.", "Choose that ZIP here. You don't need to unpack it."],
    },
  },
  agy: { name: "agy", here: { from: "agy", kind: "", none: "No agy chats on this computer. Chats you start with agy in a terminal show up here." } },
  droid: { name: "Factory Droid", here: { from: "droid", kind: "", none: "No Factory Droid chats on this computer." } },
};

export function ImportPage() {
  const [app, setApp] = useState<App>("claude");
  const [file, setFile] = useState(false);
  const { name, here, sent } = APPS[app];
  return (
    <>
      <p className="mb-4 text-sm text-soft">Copies chats into Foresail so you can read them and carry on here. The originals in {name} stay as they are.</p>
      <div className="mb-4 flex flex-wrap gap-3">
        <Choice label="Import from" value={app} options={[["claude", "Claude"], ["gpt", "GPT"], ["agy", "Gemini"], ["droid", "Droid"]]} onPick={setApp} />
        {sent && <Choice label="Which chats" value={file ? 1 : 0} options={[[0, here.kind], [1, sent.kind]]} onPick={(v) => setFile(v === 1)} />}
      </div>
      {file && sent ? <SentChats key={sent.from} {...sent} /> : <ChatsHere key={here.from} {...here} />}
    </>
  );
}

function ChatsHere({ from, none }: Here) {
  const [chats, setChats] = useState<DesktopChat[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    native.importSessions(from).then(setChats, (e) => setError(why(e)));
  }, [from]);
  if (error) return <p role="alert" className="text-sm text-cut">{error}</p>;
  if (!chats) return <p role="status" className="text-sm text-soft">Looking for chats</p>;
  if (!chats.length) return <p className="text-sm text-soft">{none}</p>;
  return <Picker rows={chats.map((c) => ({ id: c.id, title: c.title, side: c.loose ? "No folder" : nameOf(c.cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, "")), at: c.at, archived: c.archived }))} run={(ids, tick) => importChats({ from, chats: chats.filter((c) => ids.has(c.id)) }, tick)} />;
}

function SentChats({ from, why: reason, steps }: Sent) {
  const [file, setFile] = useState<{ path: string; chats: ExportChat[] } | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const choose = async () => {
    const path = await native.pickExport();
    if (!path) return;
    setError("");
    setReading(true);
    try {
      const chats = await native.importExportList(path, from);
      setFile({ path, chats: chats.sort((a, b) => +new Date(b.at) - +new Date(a.at)) });
    } catch (e) {
      setFile(null);
      setError(why(e));
    }
    setReading(false);
  };
  return (
    <>
      {!file && (
        <>
          <p className="text-sm">{reason}</p>
          <ol className="mt-3 mb-5 list-decimal space-y-1.5 pl-5 text-sm marker:text-soft">
            {steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
        </>
      )}
      <div className="mb-4 flex items-center gap-3">
        <Button solid={!file} disabled={reading} onClick={choose}><span className="flex items-center gap-2"><FileZip size={16} /> {file ? "Choose another file" : "Choose the ZIP"}</span></Button>
        <span role="status" className="min-w-0 truncate text-sm text-soft">{reading ? "Reading it" : file && nameOf(file.path)}</span>
      </div>
      {error && <p role="alert" className="text-sm text-cut">{error}</p>}
      {file && <Picker key={file.path} rows={file.chats.map((c) => ({ id: c.id, title: c.title, side: "", at: +new Date(c.at), archived: false }))} run={(ids, tick) => importChats({ from, path: file.path, chats: file.chats.filter((c) => ids.has(c.id)) }, tick)} />}
    </>
  );
}

interface Row { id: string; title: string; side: string; at: number; archived: boolean }

function Picker({ rows, run }: { rows: Row[]; run: (ids: Set<string>, tick: (done: number) => void) => Promise<{ made: number; failed: string[] }> }) {
  const threads = useHeads();
  const have = imported(threads);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(new Set<string>());
  const [progress, setProgress] = useState<{ done: number; all: number } | null>(null);
  const [result, setResult] = useState<{ made: number; failed: string[] } | null>(null);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((r) => words.every((w) => `${r.title} ${r.side}`.toLowerCase().includes(w)));
  const free = shown.filter((r) => !have.has(r.id));
  const all = free.length > 0 && free.every((r) => picked.has(r.id));

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    setPicked(next);
  };
  const start = async () => {
    setResult(null);
    setProgress({ done: 0, all: picked.size });
    try {
      setResult(await run(picked, (done) => setProgress({ done, all: picked.size })));
      setPicked(new Set());
    } catch (e) {
      setResult({ made: 0, failed: [why(e)] });
    }
    setProgress(null);
  };

  return (
    <div className="flex min-h-48 flex-1 flex-col">
      <div className="flex items-center gap-3 pb-2">
        <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-ground px-3 ring-1 ring-line ring-inset focus-within:ring-ink/50">
          <MagnifyingGlass size={14} className="shrink-0 text-soft" />
          <input aria-label="Search chats" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-soft" />
        </label>
        <Button disabled={!free.length || !!progress} onClick={() => toggle(free.map((r) => r.id), !all)}>{all ? "Clear" : "Select all"}</Button>
      </div>
      <ul aria-label="Chats" className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {shown.map((r) => {
          const added = have.has(r.id);
          const on = picked.has(r.id);
          return (
            <li key={r.id}>
              <label className={`flex h-10 items-center gap-3 rounded-lg px-2 text-sm ${added ? "text-soft" : "hover:bg-ink/6"}`}>
                <input type="checkbox" className="peer sr-only" checked={on} disabled={added || !!progress} onChange={() => toggle([r.id], !on)} />
                <span aria-hidden className={`grid size-[18px] shrink-0 place-items-center rounded-[5px] ring-inset peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink ${on ? "bg-accent text-on-accent" : added ? "" : "ring-[1.5px] ring-soft"}`}>{(on || added) && <Check size={12} weight="bold" />}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{r.title}</span>
                <span className="max-w-[35%] shrink-0 truncate text-[13px] text-soft">{[r.side, r.archived && "archived"].filter(Boolean).join(", ")}</span>
                <span className="w-14 shrink-0 text-right text-[13px] text-soft tabular-nums">{added ? "Added" : ago(r.at)}</span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="px-2 py-2 text-sm text-soft">No chat matches "{query.trim()}".</li>}
      </ul>
      <div className="flex items-center gap-4 border-t border-line pt-4">
        <div role="status" className="min-w-0 flex-1 text-sm">
          {result && result.made > 0 && <p>{result.made === 1 ? "1 chat added." : `${result.made} chats added.`}</p>}
          {result && result.failed.length > 0 && <p className="max-h-16 overflow-y-auto text-cut">{result.failed.length === 1 ? result.failed[0] : `${result.failed.length} couldn't be added. ${result.failed.join(" ")}`}</p>}
        </div>
        <Button solid disabled={!picked.size || !!progress} onClick={start}>{progress ? `Adding ${Math.min(progress.done + 1, progress.all)} of ${progress.all}` : picked.size ? `Import ${picked.size === 1 ? "1 chat" : `${picked.size} chats`}` : "Import"}</Button>
      </div>
    </div>
  );
}
