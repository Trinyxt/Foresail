import { ArrowUp, FolderSimple } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { connectWith, dropHost, keepHost, nameOf, placeAt, readAddress } from "../lib/hosts";
import { native, type SshAsk } from "../lib/native";
import { setDraft, useStore, type Placing } from "../lib/store";
import { moveChat } from "../lib/workflows";
import { Field, field } from "./AgentsPage";
import { Select } from "./Select";
import { Button, IconButton, Switch } from "./ui";

/** Adds a computer to work on over SSH, changes how it's reached, or picks a folder on it. */
export function PlaceDialog() {
  const placing = useStore((s) => s.placing);
  return placing ? <Dialog key={JSON.stringify(placing)} {...placing} /> : null;
}

/** Not a path, so it can't be mistaken for a key. */
const OTHER = "?";

const close = () => useStore.setState({ placing: null });
const last = (path: string) => path.split(/[\\/]/).pop()!;

/** The part of ssh's question worth reading out. */
const fingerprint = (question: string) => /(\S+) key fingerprint is:? ?(\S+?)\.?(?=\s|$)/.exec(question);

function Dialog({ host: given, edit, threadId }: Placing) {
  const root = useRef<HTMLDialogElement>(null);
  const { agents } = useStore.getState();
  const used = useStore((s) => s.settings.sshKeys);
  const adding = !given;
  const [address, setAddress] = useState(given ?? "");
  const [port, setPort] = useState("");
  const [name, setName] = useState(given ? nameOf(given).replace(given, "") : "");
  const [key, setKey] = useState(given ? (used[given] ?? "") : "");
  const [keys, setKeys] = useState<string[]>([]);
  const [names, setNames] = useState<string[]>([]);
  /** What ssh wants to know, and what happens once it does. */
  const [ask, setAsk] = useState<(SshAsk & { host: string; then: (host: string) => void }) | null>(null);
  const [secret, setSecret] = useState("");
  const [keep, setKeep] = useState(false);
  const [works, setWorks] = useState("");
  const [at, setAt] = useState<{ host: string; folder: string; inside: string[] } | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const asked = useRef(0);

  /** Only the latest thing asked for counts, since each takes a moment. */
  const wait = async (job: (still: () => boolean) => Promise<void>) => {
    const mine = ++asked.current;
    setBusy(true);
    setError("");
    setWorks("");
    try {
      await job(() => mine === asked.current);
    } catch (e) {
      if (mine === asked.current) setError(e instanceof Error ? e.message : String(e));
    }
    if (mine === asked.current) setBusy(false);
  };
  const look = (host: string, folder: string) => wait(async (still) => {
    const inside = await native.sshFolders(host, folder);
    if (still()) (setAt({ host, folder, inside }), setTyped(folder));
  });
  const connect = (host: string, then: (host: string) => void) => wait(async (still) => {
    const { asks } = await connectWith(host, key);
    if (!still()) return;
    if (asks?.kind === "other") throw new Error(`${nameOf(host)} asks for something each time you connect, like a code. Foresail can't do that yet.`);
    setAsk(asks && { ...asks, host, then });
    setSecret("");
    if (!asks) then(host);
  });
  const answer = () => {
    if (!ask) return;
    const { host, question, kind, then } = ask;
    wait(async (still) => {
      await native.sshAnswer(host, question, kind === "trust" ? "yes" : secret, kind !== "trust" && keep);
      if (!still()) return;
      setAsk(null);
      connect(host, then);
    });
  };

  const browse = (host: string) => look(host, useStore.getState().hosts[host].home);
  const save = (host: string) => {
    keepHost(host, name);
    if (edit) close();
    else browse(host);
  };
  const installed = (host: string) => agents.filter((a) => !a.server && useStore.getState().hosts[host]?.found[a.command]).map((a) => a.name);
  const say = (host: string) => (installed(host).length ? `Installed there: ${installed(host).join(", ")}.` : "None of your agents are installed there yet.");
  const test = (host: string) => setWorks(`Connected. ${say(host)}`);

  useEffect(() => {
    if (!root.current?.open) root.current?.showModal();
    let here = true;
    if (given && !edit) connect(given, browse);
    else {
      native.sshHosts().then((all) => here && setNames(all.filter((n) => !useStore.getState().settings.sshHosts?.some((h) => h.host === n)))).catch(() => {});
      native.sshKeys().then((all) => here && setKeys(all)).catch(() => {});
    }
    return () => void (here = false, asked.current++);
  }, []);

  const typedHost = () => {
    if (given) return given;
    const read = readAddress(address);
    const p = port.trim() || read?.port;
    if (read && (!p || /^\d{1,5}$/.test(p))) return p && p !== "22" ? `${read.host}:${p}` : read.host;
    setError(read ? "The port is a number, like 2222." : "Type an address like me@192.168.1.20, or a name from your SSH settings.");
  };
  const go = (then: (host: string) => void) => {
    const host = typedHost();
    if (host) connect(host, then);
  };
  /** A whole ssh command can be pasted, and fills in the rest. */
  const settleAddress = () => {
    const read = readAddress(address);
    if (!read || (!read.key && !read.port)) return;
    setAddress(read.host);
    if (read.port) setPort(read.port);
    if (read.key) native.sshCheckKey(read.key).then(setKey, (e) => setError(String(e)));
  };
  const pickKey = async (choice: string) => {
    setError("");
    setWorks("");
    if (choice !== OTHER) return setKey(choice);
    const file = await native.pickKey();
    if (file) native.sshCheckKey(file).then(setKey, (e) => setError(String(e)));
  };
  const use = () => at && wait(async () => {
    const project = placeAt(at.host, at.folder);
    if (threadId) await moveChat(threadId, project);
    else setDraft({ projectId: project.id });
    close();
  });

  const suggested = names.filter((n) => n !== address && n.toLowerCase().includes(address.trim().toLowerCase()));
  const join = (name: string) => `${at!.folder.replace(/\/$/, "")}/${name}`;
  const up = at && at.folder !== "/" ? at.folder.replace(/\/[^/]*\/?$/, "") || "/" : null;
  const submit = (job: () => void) => (e: FormEvent) => (e.preventDefault(), busy || job());
  const form = !at && !ask && (adding || edit);
  const print = ask && fingerprint(ask.question);
  const title = at ? `Choose a folder on ${nameOf(at.host)}` : ask?.kind === "trust" ? `Connect to ${nameOf(ask.host)} for the first time?` : ask ? `Sign in to ${nameOf(ask.host)}` : adding ? "Add SSH connection" : edit ? "Edit connection" : `Connect to ${nameOf(given!)}`;

  return (
    <dialog
      ref={root}
      aria-labelledby="place-title"
      onClose={close}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      className="m-auto w-[min(520px,calc(100vw-48px))] rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <div className="p-5">
        <h2 id="place-title" className="text-lg font-semibold tracking-tight">{title}</h2>
        {form && (
          <form id="place-form" className="mt-2 space-y-4" onSubmit={submit(() => go(save))}>
            <p className="text-sm leading-relaxed text-soft">{edit ? <>How Foresail connects to <span className="font-medium break-all text-ink">{given}</span>. To use another address, add it as a new connection.</> : "Agents run there instead of on this PC. It has to run Linux or macOS, with the agents you want installed and signed in."}</p>
            <Field label="Name" hint={adding ? "Optional. What it's called in Foresail." : undefined}><input autoFocus={edit} spellCheck={false} autoComplete="off" maxLength={60} placeholder="Build server" className={field} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            {adding && (
              <div className="grid grid-cols-[1fr_88px] gap-3">
                <Field label="SSH host"><input autoFocus required name="host" spellCheck={false} autoComplete="off" placeholder="me@192.168.1.20" className={field} value={address} disabled={busy} onBlur={settleAddress} onChange={(e) => (setAddress(e.target.value), setError(""), setWorks(""))} /></Field>
                <Field label="Port"><input inputMode="numeric" autoComplete="off" placeholder="22" className={field} value={port} disabled={busy} onChange={(e) => (setPort(e.target.value), setError(""), setWorks(""))} /></Field>
                <p className="col-span-2 -mt-1.5 text-[13px] leading-snug text-soft">An address, a name from your SSH settings, or a whole ssh command.</p>
                {suggested.length > 0 && <div role="group" aria-label="From your SSH settings" className="col-span-2 -mt-1 flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">{suggested.map((n) => <button key={n} type="button" disabled={busy} onClick={() => (setAddress(n), setError(""), setWorks(""))} className="h-7 max-w-full truncate rounded-md bg-ink/6 px-2.5 text-[13px] font-medium hover:bg-ink/12">{n}</button>)}</div>}
              </div>
            )}
            <div>
              <p className="mb-1.5 text-sm font-medium">SSH key</p>
              <Select
                label="SSH key"
                value={key}
                choices={[{ value: "", name: "Whatever SSH normally uses" }, ...[...new Set([...keys, ...Object.values(used), ...(key ? [key] : [])])].map((k) => ({ value: k, name: last(k) })), { value: OTHER, name: "Choose a file" }]}
                onPick={pickKey}
              />
              <p className="mt-1.5 text-[13px] leading-snug text-soft">{key ? <span className="break-all">{key}</span> : "Your usual keys, and the ones in your SSH settings. Foresail asks if it needs a password."}</p>
            </div>
          </form>
        )}
        {ask?.kind === "trust" && (
          <form id="place-form" className="mt-2" onSubmit={submit(answer)}>
            <p className="text-sm leading-relaxed text-soft">Make sure this is the computer you mean. Its {print?.[1] ?? "SSH"} fingerprint should be the same as the one it shows itself, or that whoever runs it gives you.</p>
            <p className="mt-3 rounded-lg bg-sunk px-3.5 py-3 font-mono text-[13px] break-all select-text">{print?.[2] ?? ask.question}</p>
          </form>
        )}
        {ask && ask.kind !== "trust" && (
          <form id="place-form" className="mt-3 space-y-3" onSubmit={submit(answer)}>
            <Field label={ask.kind === "password" ? "Password" : "Passphrase for the key"} hint={<span className="break-all">{ask.question}</span>}>
              <input autoFocus required type="password" autoComplete="off" className={field} value={secret} onChange={(e) => setSecret(e.target.value)} />
            </Field>
            <div className="flex items-center gap-4 text-sm"><p className="flex-1 font-medium">Remember it<span className="block text-[13px] leading-snug font-normal text-soft">In Windows Credential Manager. Otherwise Foresail asks again after you close it.</span></p><Switch label="Remember it" on={keep} onChange={setKeep} /></div>
          </form>
        )}
        {at && (
          <>
            {threadId && <p className="mt-2 text-sm leading-relaxed text-soft">The chat works there from now on, and the agent is told the conversation so far. Files stay where they are.</p>}
            <form className="mt-4 flex items-center gap-2" onSubmit={submit(() => (typed.startsWith("/") ? look(at.host, typed) : setError("Type the whole path, starting with a slash.")))}>
              <IconButton label="Up one folder" disabled={!up || busy} onClick={() => up && look(at.host, up)}><ArrowUp size={16} /></IconButton>
              <input aria-label="Folder" spellCheck={false} className={`${field} font-mono`} value={typed} onChange={(e) => setTyped(e.target.value)} />
            </form>
            <ul aria-label={`Folders in ${at.folder}`} aria-busy={busy} className={`mt-3 h-60 overflow-y-auto rounded-lg bg-sunk py-1.5 transition-opacity ${busy ? "opacity-60" : ""}`}>
              {at.inside.map((d) => (
                <li key={d}><button type="button" disabled={busy} onClick={() => look(at.host, join(d))} className="flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm hover:bg-ink/6"><FolderSimple size={16} className="shrink-0 text-soft" /><span className="truncate">{d}</span></button></li>
              ))}
              {!at.inside.length && <li className="px-3 py-1.5 text-sm text-soft">There are no folders in here.</li>}
            </ul>
            <p className="mt-3 text-[13px] leading-snug text-soft">{say(at.host)}</p>
          </>
        )}
        {!form && !ask && !at && busy && <p role="status" className="mt-2 text-sm text-soft">Connecting</p>}
        {works && <p role="status" className="mt-4 text-sm leading-snug">{works}</p>}
        {error && <p role="alert" className="mt-4 text-sm leading-snug text-cut">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          {form && edit && <Button className="mr-auto text-cut" disabled={busy} onClick={() => dropHost(given!).finally(close)}>Remove</Button>}
          {form && <Button className={edit ? "" : "mr-auto"} disabled={busy || !address.trim()} onClick={() => go(test)}>{busy ? "Connecting" : "Test connection"}</Button>}
          {!form && !ask && !at && !busy && <Button className="mr-auto" onClick={() => useStore.setState({ placing: { host: given, edit: true } })}>Connection settings</Button>}
          <Button onClick={close}>Cancel</Button>
          {form && <Button solid type="submit" form="place-form" disabled={busy || !address.trim()}>{edit ? "Save" : "Add SSH connection"}</Button>}
          {ask && <Button solid type="submit" form="place-form" disabled={busy}>{busy ? "Connecting" : ask.kind === "trust" ? "Trust and connect" : "Sign in"}</Button>}
          {at && <Button solid disabled={busy} onClick={use}>{threadId ? "Move chat here" : "Use this folder"}</Button>}
          {!form && !ask && !at && <Button solid disabled={busy} onClick={() => connect(given!, browse)}>{busy ? "Connecting" : "Try again"}</Button>}
        </div>
      </div>
    </dialog>
  );
}
