import { useEffect, useRef, useState, type FormEvent } from "react";
import { placeOf } from "../lib/places";
import { isSpace, membersOf, removeSpace, saveSpace } from "../lib/spaces";
import { go, pickProject, setDraft, usePick, useStore } from "../lib/store";
import { field } from "./AgentsPage";
import { Button } from "./ui";

/** Makes a workspace, or changes which folders one has. */
export function SpaceDialog() {
  const spacing = useStore((s) => s.spacing);
  return spacing ? <Dialog key={spacing.id ?? "new"} {...spacing} /> : null;
}

const close = () => useStore.setState({ spacing: null });

function Dialog({ id, first, removing: asked = false }: { id?: string; first?: string; removing?: boolean }) {
  const root = useRef<HTMLDialogElement>(null);
  const { projects } = usePick("projects");
  const space = projects.find((p) => p.id === id);
  const [picked, setPicked] = useState(() => (space ? membersOf(space) : membersOf(projects.find((p) => p.id === first))).map((p) => p.id));
  const [name, setName] = useState(space?.name ?? "");
  const [removing, setRemoving] = useState(asked);
  // A chat runs on one computer, so its folders are all on that one.
  const [host] = useState(() => placeOf(projects.find((p) => p.id === picked[0])?.path ?? "")?.host);
  const all = projects.filter((p) => !isSpace(p) && placeOf(p.path)?.host === host);
  const chosen = picked.flatMap((p) => all.find((x) => x.id === p) ?? []);
  const usual = chosen.map((p) => p.name).join(" and ").slice(0, 60);

  useEffect(() => {
    if (!root.current?.open) root.current?.showModal();
  }, []);

  const toggle = (p: string) => setPicked((now) => (now.includes(p) ? now.filter((x) => x !== p) : [...now, p]));
  const add = async () => {
    const project = await pickProject();
    if (project) setPicked((now) => [...new Set([...now, project.id])]);
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (chosen.length < 2) return;
    const made = saveSpace(id, name.trim() || usual, chosen.map((p) => p.id));
    if (!id) (setDraft({ projectId: made.id }), go({ page: "home" }));
    close();
  };

  return (
    <dialog
      ref={root}
      aria-labelledby="space-title"
      onClose={close}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      className="m-auto w-[min(520px,calc(100vw-48px))] rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <form className="p-5" onSubmit={save}>
        <h2 id="space-title" className="text-lg font-semibold tracking-tight">{removing ? `Remove ${space?.name}?` : id ? "Edit workspace" : "New workspace"}</h2>
        {removing ? (
          <p className="mt-2 text-sm leading-relaxed text-soft">Its folders and chats stay. Those chats carry on in the one folder they started in, and ones in separate copies keep their copies. Notes, instructions and keys you gave the workspace itself are deleted.</p>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-soft">Put project folders together that belong together, such as an app and its website. Agents in a chat there can read and change all of them. If you start one in a separate copy, folders without Git are still changed directly.</p>
            <label className="mt-4 block text-sm font-medium">Name<input autoFocus={!!id} spellCheck={false} autoComplete="off" maxLength={60} placeholder={usual || "Shop"} className={`${field} mt-1.5 font-normal`} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <p className="mt-4 text-sm font-medium">Folders</p>
            <ul aria-label="Folders" className="mt-1.5 max-h-60 overflow-y-auto rounded-lg bg-sunk py-1.5">
              {all.map((p) => (
                <li key={p.id} className="flex items-center pr-3 text-sm hover:bg-ink/6">
                  <label className="flex min-w-0 flex-1 items-start gap-3 py-1.5 pr-3 pl-3">
                    <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} className="mt-0.5 size-4 shrink-0 accent-accent" />
                    <span className="min-w-0 flex-1"><span className="font-medium">{p.name}</span><span className="block truncate text-[13px] text-soft" title={p.path}>{placeOf(p.path)?.folder ?? p.path}</span></span>
                  </label>
                  {chosen.length > 1 && (chosen[0].id === p.id ? (
                    <span className="shrink-0 px-2 text-[13px] font-medium">Agents start here</span>
                  ) : picked.includes(p.id) && (
                    <button type="button" aria-label={`Start agents in ${p.name}`} onClick={() => setPicked([p.id, ...picked.filter((x) => x !== p.id)])} className="h-7 shrink-0 rounded-md px-2 text-[13px] text-soft hover:bg-ink/8 hover:text-ink">Start here</button>
                  ))}
                </li>
              ))}
              {!all.length && <li className="px-3 py-1.5 text-sm text-soft">You haven't used any folders yet. Add the first one below.</li>}
            </ul>
            {host ? <p className="mt-2 text-[13px] leading-snug text-soft">These are the folders you've used on this computer. Pick another one for a new chat first, and it shows up here.</p> : <Button className="mt-2" onClick={add}>Add a folder</Button>}
            {id && <p className="mt-4 text-[13px] leading-snug text-soft">Chats you've already started here get these folders with their next message. Ones in a separate copy keep the folders they have.</p>}
          </>
        )}
        <div className="mt-5 flex items-center justify-end gap-2">
          {id && !removing && <Button className="mr-auto text-cut" onClick={() => setRemoving(true)}>Remove</Button>}
          {!removing && chosen.length < 2 && <p className={`text-[13px] text-soft ${id ? "" : "mr-auto"}`}>Pick at least two folders.</p>}
          <Button onClick={() => (removing && !asked ? setRemoving(false) : close())}>{removing ? "Keep it" : "Cancel"}</Button>
          {removing ? <Button className="bg-cut! text-ground! ring-0!" onClick={() => removeSpace(id!).finally(close)}>Remove workspace</Button> : <Button solid type="submit" disabled={chosen.length < 2}>{id ? "Save" : "Make workspace"}</Button>}
        </div>
      </form>
    </dialog>
  );
}
