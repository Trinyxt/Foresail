import { ArrowUp, Desktop, FolderSimple } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { addPlace, checkHost, needsTrust } from "../lib/hosts";
import { native } from "../lib/native";
import { placeOf } from "../lib/places";
import { useStore } from "../lib/store";
import { Field, field } from "./AgentsPage";
import { Button, IconButton } from "./ui";

/** Picks a folder on another computer. */
export function PlaceDialog() {
  const open = useStore((s) => s.placing);
  return open ? <Dialog /> : null;
}

const close = () => useStore.setState({ placing: false });

function Dialog() {
  const root = useRef<HTMLDialogElement>(null);
  const { projects, agents } = useStore.getState();
  const [names, setNames] = useState<string[]>([...new Set(projects.flatMap((p) => placeOf(p.path)?.host ?? []))]);
  const [host, setHost] = useState("");
  const [at, setAt] = useState<{ host: string; folder: string; inside: string[] } | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const asked = useRef(0);

  useEffect(() => {
    if (!root.current?.open) root.current?.showModal();
    let here = true;
    native.sshHosts().then((all) => here && setNames((now) => [...new Set([...now, ...all])])).catch(() => {});
    return () => void (here = false);
  }, []);

  /** Only the latest thing asked for counts, since each takes a moment. */
  const wait = async (job: (still: () => boolean) => Promise<void>) => {
    const mine = ++asked.current;
    setBusy(true);
    setError("");
    try {
      await job(() => mine === asked.current);
    } catch (e) {
      if (mine === asked.current) setError(String(e));
    }
    if (mine === asked.current) setBusy(false);
  };
  const look = (host: string, folder: string) => wait(async (still) => {
    const inside = await native.sshFolders(host, folder);
    if (still()) (setAt({ host, folder, inside }), setTyped(folder));
  });
  const connect = (to: string) => {
    const host = to.trim();
    if (!host) return;
    setHost(host);
    wait(async (still) => {
      const { home } = await checkHost(host);
      if (still()) await look(host, home);
    });
  };
  const join = (name: string) => `${at!.folder.replace(/\/$/, "")}/${name}`;
  const up = at && at.folder !== "/" ? at.folder.replace(/\/[^/]*\/?$/, "") || "/" : null;
  const ready = at && agents.filter((a) => !a.server && useStore.getState().hosts[at.host]?.found[a.command]).map((a) => a.name);

  return (
    <dialog
      ref={root}
      aria-labelledby="place-title"
      onClose={close}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      className="m-auto w-[min(520px,calc(100vw-48px))] rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <div className="p-5">
        <h2 id="place-title" className="text-lg font-semibold tracking-tight">{at ? `Choose a folder on ${at.host}` : "Work on another computer"}</h2>
        {!at ? (
          <form className="mt-2" onSubmit={(e) => (e.preventDefault(), connect(host))}>
            <p className="mb-4 text-sm leading-relaxed text-soft">Agents run there instead of on this PC, over SSH. It has to run Linux or macOS, and have the agents you want installed and signed in.</p>
            <Field label="Computer" hint="Add the port at the end if it isn't 22, like me@example.com:2222.">
              <input autoFocus required spellCheck={false} autoComplete="off" placeholder="me@192.168.1.20" className={field} value={host} disabled={busy} onChange={(e) => (setHost(e.target.value), setError(""))} />
            </Field>
            {names.length > 0 && (
              <ul aria-label="Computers you know" className="mt-4 max-h-44 overflow-y-auto rounded-lg bg-sunk py-1.5">
                {names.map((n) => (
                  <li key={n}><button type="button" disabled={busy} onClick={() => connect(n)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-ink/6"><Desktop size={16} className="shrink-0 text-soft" /><span className="truncate">{n}</span></button></li>
                ))}
              </ul>
            )}
          </form>
        ) : (
          <>
            <form className="mt-4 flex items-center gap-2" onSubmit={(e) => (e.preventDefault(), typed.startsWith("/") ? look(at.host, typed) : setError("Type the whole path, starting with a slash."))}>
              <IconButton label="Up one folder" disabled={!up || busy} onClick={() => up && look(at.host, up)}><ArrowUp size={16} /></IconButton>
              <input aria-label="Folder" spellCheck={false} className={`${field} font-mono`} value={typed} onChange={(e) => setTyped(e.target.value)} />
            </form>
            <ul aria-label={`Folders in ${at.folder}`} aria-busy={busy} className={`mt-3 h-60 overflow-y-auto rounded-lg bg-sunk py-1.5 transition-opacity ${busy ? "opacity-60" : ""}`}>
              {at.inside.map((d) => (
                <li key={d}><button type="button" disabled={busy} onClick={() => look(at.host, join(d))} className="flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm hover:bg-ink/6"><FolderSimple size={16} className="shrink-0 text-soft" /><span className="truncate">{d}</span></button></li>
              ))}
              {!at.inside.length && <li className="px-3 py-1.5 text-sm text-soft">There are no folders in here.</li>}
            </ul>
            <p className="mt-3 text-[13px] leading-snug text-soft">{ready?.length ? `Installed there: ${ready.join(", ")}.` : "None of your agents are installed there yet."}</p>
          </>
        )}
        {error && <p role="alert" className="mt-4 text-sm leading-snug text-cut">{error}</p>}
        {error && needsTrust(error) && <p className="mt-1 text-sm leading-snug text-soft">A window opens and shows the computer's fingerprint. Type yes if it's right, then connect again here.</p>}
        <div className="mt-5 flex justify-end gap-2">
          {error && needsTrust(error) && <Button className="mr-auto" onClick={() => native.sshConsole(host.trim()).catch((e) => setError(String(e)))}>Check it in a window</Button>}
          {at && <Button className="mr-auto" disabled={busy} onClick={() => (setAt(null), setError(""))}>Other computer</Button>}
          <Button onClick={close}>Cancel</Button>
          {at ? <Button solid disabled={busy} onClick={() => (addPlace(at.host, at.folder), close())}>Use this folder</Button> : <Button solid disabled={busy || !host.trim()} onClick={() => connect(host)}>{busy ? "Connecting" : "Connect"}</Button>}
        </div>
      </div>
    </dialog>
  );
}
