import { GithubLogo, Lock, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { cloneInto, folderOf, owners, putOnGitHub, repoIn, repoName, reposOf, stopClone, type Owners, type Repo } from "../lib/hub";
import { native, openLink } from "../lib/native";
import { placeOf } from "../lib/places";
import { isSpace } from "../lib/spaces";
import { go, keepProject, setDraft, uid, useStore } from "../lib/store";
import { field } from "./AgentsPage";
import { Select } from "./Select";
import { ago, Button, WorkingText } from "./ui";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Sheet({ title, busy, onClose, onSubmit, children }: { title: string; /** Can't be closed by accident. */ busy: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode }) {
  const root = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!root.current?.open) root.current?.showModal();
  }, []);
  return (
    <dialog
      ref={root}
      aria-labelledby="hub-title"
      onCancel={(e) => busy && e.preventDefault()}
      onClose={onClose}
      onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}
      className="m-auto w-[min(520px,calc(100vw-48px))] rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <form className="p-5" onSubmit={(e: FormEvent) => (e.preventDefault(), onSubmit())}>
        <h2 id="hub-title" className="text-lg font-semibold tracking-tight">{title}</h2>
        {children}
      </form>
    </dialog>
  );
}

/** Puts a folder on GitHub as a new repository. */
export function PublishDialog() {
  const path = useStore((s) => s.publishing);
  return path ? <Publish key={path} path={path} /> : null;
}

function Publish({ path }: { path: string }) {
  const [who, setWho] = useState<Owners>();
  const [to, setTo] = useState("");
  const [name, setName] = useState(() => repoName(path.split(/[\\/]/).filter(Boolean).pop() ?? ""));
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState<{ secrets: string[]; committed: boolean }>();
  const [url, setUrl] = useState("");
  const close = () => useStore.setState({ publishing: null });
  useEffect(() => {
    owners().then((o) => (setWho(o), setTo(o.me)), (e) => setError(words(e)));
  }, []);

  const put = async (secrets?: "out" | "in") => {
    if (!who || busy || !repoName(name)) return;
    setBusy(true);
    setError("");
    try {
      const got = await putOnGitHub(path, { owner: who, to, name: repoName(name), hidden, secrets });
      if ("url" in got) setUrl(got.url || `https://github.com/${to}/${repoName(name)}`);
      else setAsked(got);
    } catch (e) {
      setError(words(e));
    }
    setBusy(false);
  };

  const fixed = repoName(name);
  const buttons = "mt-5 flex items-center justify-end gap-2";
  const trouble = error && <p role="alert" className="mt-3 text-sm leading-snug text-cut">{error}</p>;
  if (url)
    return (
      <Sheet title="It's on GitHub" busy={false} onClose={close} onSubmit={close}>
        <p className="mt-2 text-sm leading-relaxed text-soft">{hidden ? "Only you and people you invite can see it." : "Anyone can see it."} New commits go there when you press Push.</p>
        <p className="mt-3 rounded-lg bg-sunk px-3 py-2.5 text-sm break-all select-text">{url.replace("https://", "")}</p>
        <div className={buttons}><Button onClick={() => openLink(url)}>Open it</Button><Button solid type="submit" autoFocus>Done</Button></div>
      </Sheet>
    );
  if (asked)
    return (
      <Sheet title="Do these belong on GitHub?" busy={busy} onClose={close} onSubmit={() => {}}>
        <p className="mt-2 text-sm leading-relaxed text-soft">
          {asked.committed ? "Files like these usually have passwords or keys in them, and they're already in your commits. Taking them out now wouldn't take them out of older commits." : "Files like these usually have passwords or keys in them. Left out, they stay on this PC and Git ignores them from now on."}
          {!hidden && " This repository will be public, so anyone could read them."}
        </p>
        <ul aria-label="Files" className="mt-3 max-h-48 overflow-y-auto rounded-lg bg-sunk px-3 py-2 font-mono text-[13px] leading-6 break-all">{asked.secrets.map((f) => <li key={f}>{f}</li>)}</ul>
        {trouble}
        <div className={buttons}>
          {busy && <span className="mr-auto text-sm"><WorkingText>Putting it on GitHub</WorkingText></span>}
          <Button disabled={busy} onClick={close}>Cancel</Button>
          <Button disabled={busy} onClick={() => put("in")}>{asked.committed ? "Put it there anyway" : "Include them"}</Button>
          {!asked.committed && <Button solid autoFocus disabled={busy} onClick={() => put("out")}>Leave them out</Button>}
        </div>
      </Sheet>
    );
  return (
    <Sheet title="Put on GitHub" busy={busy} onClose={close} onSubmit={put}>
      <p className="mt-2 text-sm leading-relaxed text-soft">Makes a new repository from <span className="break-all text-ink">{path}</span> and puts its commits there. If it has none yet, everything in the folder goes in the first one.</p>
      <div className="mt-4 flex items-end gap-2">
        {who && who.groups.length > 0 && <div className="w-44 shrink-0 text-sm font-medium"><span className="mb-1.5 block">Account</span><Select label="Account" value={to} choices={[who.me, ...who.groups].map((g) => ({ value: g, name: g }))} onPick={setTo} className="[&_button]:h-10 w-full" /></div>}
        <label className="block min-w-0 flex-1 text-sm font-medium">Name<input autoFocus spellCheck={false} autoComplete="off" maxLength={100} className={`${field} mt-1.5 font-normal`} value={name} onChange={(e) => setName(e.target.value)} /></label>
      </div>
      {fixed && fixed !== name.trim() && <p className="mt-1.5 text-[13px] text-soft">GitHub will call it {fixed}.</p>}
      <div role="radiogroup" aria-label="Who can see it" className="mt-4 grid grid-cols-2 gap-2">
        {([[true, "Private", "Only you and people you invite"], [false, "Public", "Anyone can see the files"]] as const).map(([value, title, hint]) => (
          <button key={title} type="button" role="radio" aria-checked={hidden === value} onClick={() => setHidden(value)} className="rounded-lg px-3 py-2.5 text-left text-sm ring-1 ring-line ring-inset hover:bg-ink/6 aria-checked:bg-ink/10 aria-checked:ring-ink/50">
            <span className="block font-medium">{title}</span><span className="block text-[13px] leading-snug text-soft">{hint}</span>
          </button>
        ))}
      </div>
      {trouble}
      <div className={buttons}>
        <span className="mr-auto min-w-0 truncate text-[13px] text-soft">{busy ? <WorkingText>Putting it on GitHub</WorkingText> : who ? `Signed in as ${who.me}` : !error && "Checking your GitHub account"}</span>
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button solid type="submit" disabled={busy || !who || !fixed}>Put on GitHub</Button>
      </div>
    </Sheet>
  );
}

/** Gets a copy of a repository and adds it as a project. */
export function CloneDialog() {
  return useStore((s) => s.cloning) ? <Clone /> : null;
}

function Clone() {
  const [repos, setRepos] = useState<Repo[]>();
  const [trouble, setTrouble] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  // Next to the project they used last.
  const [parent, setParent] = useState(() => useStore.getState().projects.find((p) => !isSpace(p) && !placeOf(p.path))?.path.replace(/[\\/]+[^\\/]+[\\/]*$/, "") ?? "");
  const [run, setRun] = useState("");
  const [error, setError] = useState("");
  const close = () => useStore.setState({ cloning: false });
  useEffect(() => {
    reposOf().then(setRepos, (e) => setTrouble(words(e)));
  }, []);

  const typed = repoIn(query);
  const parts = query.toLowerCase().split(/\s+/).filter(Boolean);
  const exact = typed && repos?.find((r) => r.name.toLowerCase() === typed.name.toLowerCase());
  const shown = exact ? [exact] : (repos ?? []).filter((r) => parts.every((w) => `${r.name} ${r.about}`.toLowerCase().includes(w)));
  // An address that isn't in the list can still be got.
  const other = typed && !exact && !shown.length ? typed : undefined;
  const chosen = other ?? (() => { const r = shown.find((r) => r.name === picked) ?? exact; return r && { name: r.name, from: `https://github.com/${r.name}.git` }; })();

  const folder = async () => setParent((await native.pickFolder("Choose where to keep it")) ?? parent);
  const get = async () => {
    if (!chosen || !parent || run) return;
    const id = uid();
    setRun(id);
    setError("");
    try {
      const project = keepProject(await cloneInto(parent, chosen, !other, id));
      setDraft({ projectId: project.id });
      go({ page: "home" });
      close();
    } catch (e) {
      setError(words(e));
      setRun("");
    }
  };

  return (
    <Sheet title="Clone a repository" busy={!!run} onClose={close} onSubmit={get}>
      <p className="mt-2 text-sm leading-relaxed text-soft">Gets a copy of a repository onto this PC and adds it as a project.</p>
      <label className={`${field} mt-4 flex items-center gap-2 text-soft focus-within:ring-ink/50`}>
        <MagnifyingGlass size={15} className="shrink-0" />
        <input autoFocus aria-label="Find a repository" placeholder="Search yours, or paste a link" spellCheck={false} autoComplete="off" disabled={!!run} value={query} onChange={(e) => setQuery(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none select-text" />
      </label>
      <div role="radiogroup" aria-label="Repositories" className="mt-2 h-60 overflow-y-auto rounded-lg bg-sunk p-1.5">
        {other && <div className="flex items-center gap-2 rounded-md bg-ink/10 px-2.5 py-2 text-sm font-medium"><GithubLogo size={16} className="shrink-0" /><span className="truncate">{other.name}</span></div>}
        {shown.map((r) => (
          <button key={r.name} type="button" role="radio" aria-checked={chosen?.name === r.name} disabled={!!run} onClick={() => setPicked(r.name)} className="block w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-ink/6 aria-checked:bg-ink/10">
            <span className="flex items-center gap-1.5"><span className="truncate font-medium">{r.name}</span>{r.hidden && <Lock size={13} aria-label="Private" className="shrink-0 text-soft" />}<span className="ml-auto shrink-0 pl-2 text-[13px] text-soft">{r.at ? ago(r.at) : ""}</span></span>
            {r.about && <span className="block truncate text-[13px] text-soft">{r.about}</span>}
          </button>
        ))}
        {!shown.length && !other && <p role="status" className="px-2.5 py-2 text-sm leading-snug text-soft">{trouble ? `${trouble} You can still paste a link above.` : !repos ? "Looking" : query.trim() ? "None of yours match. Paste a link to get one from someone else." : "You don't have any repositories yet. Paste a link to get one from someone else."}</p>}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <p className="min-w-0 flex-1 text-sm"><span className="font-medium">Goes in</span><span className="block truncate text-[13px] text-soft" title={parent}>{parent ? `${parent.replace(/[\\/]+$/, "")}${parent.includes("\\") ? "\\" : "/"}${chosen ? folderOf(chosen.from) : ""}` : "No folder picked yet"}</span></p>
        <Button disabled={!!run} onClick={folder}>{parent ? "Change" : "Choose a folder"}</Button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm leading-snug text-cut">{error}</p>}
      <div className="mt-5 flex items-center justify-end gap-2">
        {run && <span className="mr-auto text-sm"><WorkingText>Getting it</WorkingText></span>}
        <Button onClick={() => (run ? stopClone(run) : close())}>{run ? "Stop" : "Cancel"}</Button>
        <Button solid type="submit" disabled={!!run || !chosen || !parent}>Clone</Button>
      </div>
    </Sheet>
  );
}
