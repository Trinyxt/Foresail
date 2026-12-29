import { winOf } from "../lib/frames";
import { frontWindow, inOwnWindow, openWindow, putBack } from "../lib/windows";
import { placeName } from "../lib/places";
import { AppWindow, Archive, ArrowDown, ArrowUp, Check, CheckSquare, Columns, ArrowBendDownRight, ArrowBendUpLeft, DownloadSimple, Folder, FolderMinus, FolderPlus, NotePencil, PencilSimple, PushPin, PushPinSlash, Stack, Trash } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { deleteFolder, isSpaceFolder, moveFolderTo, moveToFolder, moveUnder, newFolder, placeFolder, renameFolder, spaceAround, visibleFolders } from "../lib/folders";
import { deleteThreads } from "../lib/runner";
import { startSelecting } from "../lib/select";
import { archive, familyOf, go, leaveSplit, openBeside, panesOf, patchThread, setDraft, useHead, useHeads, useStore } from "../lib/store";
import { newSubchat } from "../lib/talk";
import { copiesOf, isSpace } from "../lib/spaces";
import { hasCopy } from "../lib/versions";
import type { Folder as FolderType, Head } from "../lib/types";
import { Submenu } from "./Submenu";
import { Button } from "./ui";

const WIDTH = 232;

/** The menu for a thread or a folder. Opens from its dots, a right-click, or the title at the top. */
export function ThreadMenu() {
  const menu = useStore((s) => s.menu);
  const thread = useHead(menu?.id);
  const folder = useStore((s) => s.folders.find((f) => f.id === s.menu?.id));
  const key = menu ? `${menu.id} ${menu.x} ${menu.y}` : "";
  if (menu && folder) return <Shell key={key} {...menu} label={`Actions for ${folder.name}`}><FolderItems folder={folder} /></Shell>;
  return menu && thread ? <Shell key={key} {...menu} label={`Actions for ${thread.title}`}><ThreadItems thread={thread} place={menu.place === "title" ? "title" : "row"} /></Shell> : null;
}

const close = () => useStore.setState({ menu: null });

function Item({ icon, children, run, danger, checked }: { icon?: ReactNode; children: ReactNode; run: () => void; danger?: boolean; checked?: boolean }) {
  return (
    <button type="button" data-option role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} onClick={() => (close(), run())} className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium outline-none hover:bg-ink/6 focus:bg-ink/6 ${danger ? "text-cut" : ""}`}>
      {icon} <span className="min-w-0 flex-1 truncate">{children}</span> {checked && <Check size={14} weight="bold" />}
    </button>
  );
}

function Shell({ x, y, label, children }: { x: number; y: number; label: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const before = useRef(frontWindow().document.activeElement as HTMLElement | null);
  const [top, setTop] = useState(y);

  useLayoutEffect(() => setTop(Math.max(8, Math.min(y, winOf(root.current).innerHeight - root.current!.offsetHeight - 8))), [y]);
  useEffect(() => {
    const w = winOf(root.current);
    // Without the ones in a menu that's open beside it.
    const items = () => [...root.current!.querySelectorAll<HTMLElement>("button")].filter((b) => !b.closest("[popover]"));
    items()[0].focus();
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && close();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        close();
        before.current?.focus();
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = items();
      const at = all.indexOf(w.document.activeElement as HTMLElement);
      all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus();
    };
    w.addEventListener("pointerdown", outside);
    w.addEventListener("keydown", keys);
    w.addEventListener("resize", close);
    w.addEventListener("blur", close);
    return () => {
      w.removeEventListener("pointerdown", outside);
      w.removeEventListener("keydown", keys);
      w.removeEventListener("resize", close);
      w.removeEventListener("blur", close);
    };
  }, []);
  return (
    <motion.div
      ref={root}
      role="menu"
      aria-label={label}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 600, damping: 38 }}
      style={{ width: WIDTH, left: Math.max(8, Math.min(x, frontWindow().innerWidth - WIDTH - 8)), top, transformOrigin: "top left" }}
      className="fixed z-50 rounded-xl bg-raised p-1.5 shadow-lift ring-1 ring-line"
    >
      {children}
    </motion.div>
  );
}

function ThreadItems({ thread, place }: { thread: Head; place: "row" | "title" }) {
  const { view, threads, folders, projects } = useStore.getState();
  const open = view.page === "thread" ? view.id : "";
  const together = panesOf(thread.id, threads).length > 1;
  const inside = folders.some((f) => f.id === thread.folder);
  const parent = threads.find((t) => t.id === thread.parentId);
  const opened = threads.find((t) => t.id === open);
  return (
    <>
      {!thread.settled && <Item icon={<ArrowBendDownRight size={16} />} run={() => newSubchat(thread.id)}>New subchat</Item>}
      {!thread.settled && !parent && <Item icon={thread.pinned ? <PushPinSlash size={16} /> : <PushPin size={16} />} run={() => patchThread(thread.id, (t) => ({ pinned: !t.pinned }))}>{thread.pinned ? "Unpin" : "Pin to top"}</Item>}
      <Item icon={<PencilSimple size={16} />} run={() => useStore.setState({ renaming: { id: thread.id, place } })}>Rename</Item>
      {parent && <Item icon={<ArrowBendUpLeft size={16} />} run={() => patchThread(thread.id, () => ({ parentId: undefined }))}>Make it a chat of its own</Item>}
      {!thread.settled && opened && !opened.settled && open !== thread.id && opened.parentId !== thread.id && thread.parentId !== (opened.parentId ?? open) && <Item icon={<ArrowBendDownRight size={16} />} run={() => moveUnder(thread.id, open)}>Put under the open chat</Item>}
      {!thread.settled && !parent && (
        <Submenu label="Move to folder" icon={<Folder size={16} />}>
          {folders.map((f) => <Item key={f.id} checked={f.id === thread.folder} run={() => moveToFolder(thread.id, f.id)}>{f.name}</Item>)}
          <div className={folders.length ? "mt-1 border-t border-line pt-1" : ""}>
            {inside && <Item icon={<FolderMinus size={16} />} run={() => moveToFolder(thread.id, undefined)}>Take out of folder</Item>}
            <Item icon={<FolderPlus size={16} />} run={() => newFolder(thread.id)}>New folder</Item>
          </div>
        </Submenu>
      )}
      {together ? <Item icon={<Columns size={16} />} run={() => leaveSplit(thread.id)}>Take out of split view</Item> : open && open !== thread.id && !inOwnWindow(thread.id) && <Item icon={<Columns size={16} />} run={() => openBeside(thread.id)}>Open beside this one</Item>}
      {inOwnWindow(thread.id) ? <Item icon={<AppWindow size={16} />} run={() => putBack(thread.id)}>Put back in the main window</Item> : <Item icon={<AppWindow size={16} />} run={() => void openWindow(thread.id).catch(console.error)}>Open in its own window</Item>}
      {hasCopy(thread, projects) && <Item icon={<DownloadSimple size={16} />} run={() => useStore.setState({ comparing: thread.id })}>Bring into project</Item>}
      <Item icon={<Archive size={16} />} run={() => archive(thread.id, !thread.settled)}>{thread.settled ? "Take out of archive" : "Archive"}</Item>
      {place === "row" && <Item icon={<CheckSquare size={16} />} run={() => startSelecting([thread.id])}>Select</Item>}
      <div className="mt-1 border-t border-line pt-1"><Item icon={<Trash size={16} />} run={() => useStore.setState({ deleting: familyOf(thread.id) })} danger>Delete</Item></div>
    </>
  );
}

function FolderItems({ folder }: { folder: FolderType }) {
  const { folders, threads, projects } = useStore.getState();
  const around = spaceAround(folder);
  // Only the ones it can trade places with.
  const shown = visibleFolders(threads, folders).filter((f) => spaceAround(f)?.id === around?.id);
  const at = shown.findIndex((f) => f.id === folder.id);
  const within = new Set(folders.filter((f) => f.id === folder.id || spaceAround(f)?.id === folder.id).map((f) => f.id));
  const others = isSpaceFolder(folder, projects) ? [] : folders.filter((f) => isSpaceFolder(f, projects) && f.id !== around?.id);
  const inside = threads.filter((t) => t.folder && within.has(t.folder) && !t.settled && !t.pinned).map((t) => t.id);
  const space = projects.find((p) => p.id === folder.projectId && isSpace(p));
  const swap = (with_: number) => placeFolder(folder.id, folders.indexOf(shown[with_]));
  return (
    <>
      {space && <Item icon={<NotePencil size={16} />} run={() => (setDraft({ projectId: space.id }), go({ page: "home" }))}>New chat</Item>}
      <Item icon={<PencilSimple size={16} />} run={() => useStore.setState({ renamingFolder: folder.id })}>Rename</Item>
      {space && <Item icon={<Stack size={16} />} run={() => useStore.setState({ spacing: { id: space.id } })}>Edit workspace</Item>}
      {at > 0 && <Item icon={<ArrowUp size={16} />} run={() => swap(at - 1)}>Move up</Item>}
      {at < shown.length - 1 && <Item icon={<ArrowDown size={16} />} run={() => swap(at + 1)}>Move down</Item>}
      {others.length > 0 && <Submenu label="Move to workspace" icon={<Stack size={16} />}>{others.map((f) => <Item key={f.id} run={() => moveFolderTo(folder.id, f.id)}>{f.name}</Item>)}</Submenu>}
      {around && <Item icon={<FolderMinus size={16} />} run={() => moveFolderTo(folder.id, undefined)}>Take out of workspace</Item>}
      {inside.length > 0 && <Item icon={<CheckSquare size={16} />} run={() => startSelecting(inside)}>Select its chats</Item>}
      <div className="mt-1 border-t border-line pt-1">{space ? <Item icon={<Trash size={16} />} run={() => useStore.setState({ spacing: { id: space.id, removing: true } })} danger>Remove workspace</Item> : <Item icon={<Trash size={16} />} run={() => deleteFolder(folder.id)} danger>Delete folder, keep chats</Item>}</div>
    </>
  );
}

/** Edits a thread's title in place. */
export function RenameInput({ thread, className }: { thread: Head; className: string }) {
  return <NameInput label="Chat name" name={thread.title} className={className} onDone={(title) => {
    if (title) patchThread(thread.id, () => ({ title, titled: true }));
    useStore.setState({ renaming: null });
  }} />;
}

export function FolderNameInput({ folder, className }: { folder: FolderType; className: string }) {
  return <NameInput label="Folder name" name={folder.name} className={className} onDone={(name) => {
    if (name) renameFolder(folder, name);
    useStore.setState({ renamingFolder: null });
  }} />;
}

/** Enter or clicking away saves, Escape doesn't. */
function NameInput({ label, name, className, onDone }: { label: string; name: string; className: string; onDone: (name: string) => void }) {
  const [text, setText] = useState(name);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? text.trim() : "");
  };
  return (
    <input
      autoFocus
      aria-label={label}
      value={text}
      maxLength={120}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      }}
      className={`rounded-md bg-raised px-2 ring-1 ring-ink/40 select-text ${className}`}
    />
  );
}

export function DeleteDialog() {
  const ids = useStore((s) => s.deleting);
  const threads = useHeads().filter((t) => ids?.includes(t.id));
  return ids && threads.length ? <Confirm key={ids.join()} threads={threads} /> : null;
}

function Confirm({ threads }: { threads: Head[] }) {
  const root = useRef<HTMLDialogElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const projects = useStore((s) => s.projects);
  const close = () => useStore.setState({ deleting: null });
  const many = threads.length > 1;
  const [thread] = threads;
  const busy = threads.filter((t) => t.status === "working" || t.status === "waiting").length;
  const hasOwn = (t: Head) => (t.parts ? copiesOf(t).length > 0 : projects.some((p) => p.id === t.projectId && !isSpace(p) && p.path !== t.cwd));
  const path = <span className="font-mono text-[13px] break-all">{(thread.parts ? copiesOf(thread).map((p) => p.path) : [thread.cwd]).map(placeName).join(", ")}</span>;

  useEffect(() => {
    if (!root.current?.open) root.current?.showModal();
    // With many at stake, Enter cancels.
    (many ? (yes.current?.previousElementSibling as HTMLElement | null) : yes.current)?.focus();
  }, []);
  return (
    <dialog
      ref={root}
      aria-labelledby="delete-title"
      onClose={close}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      className="m-auto w-[min(420px,calc(100vw-48px))] rounded-2xl bg-raised text-ink shadow-lift ring-1 ring-line backdrop:bg-ground/60"
    >
      <div className="p-5">
        <h2 id="delete-title" className="text-lg font-semibold tracking-tight">{many ? `Delete ${threads.length} chats?` : "Delete this chat?"}</h2>
        {many ? (
          <>
            <p className="mt-2 text-sm leading-relaxed text-soft">They will be gone for good.{busy > 0 && ` ${busy} of them ${busy === 1 ? "is" : "are"} still working and will be stopped.`} Files they changed stay as they are{threads.some(hasOwn) && ", and so do their separate copies of a project"}.</p>
            <ul tabIndex={0} aria-label="Chats to delete" className="mt-3 max-h-44 overflow-y-auto rounded-lg bg-sunk px-3.5 py-2.5 text-sm leading-7">{threads.map((t) => <li key={t.id} className="truncate">{t.title}</li>)}</ul>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-soft">
              <span className="font-medium break-words text-ink">{thread.title}</span> will be gone for good.
              {busy > 0 && " Its agent is still working and will be stopped."} Files it changed stay as they are.
            </p>
            {hasOwn(thread) && <p className="mt-2 text-sm leading-relaxed text-soft">Its separate copy of the project also stays, in {path}.</p>}
            {!thread.projectId && <p className="mt-2 text-sm leading-relaxed text-soft">Anything it made is in {path}.</p>}
          </>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <button ref={yes} type="button" onClick={() => (close(), deleteThreads(threads.map((t) => t.id)))} className="h-9 rounded-lg bg-cut px-3.5 text-sm font-medium text-ground transition hover:opacity-85 active:translate-y-px">{many ? `Delete ${threads.length} chats` : "Delete"}</button>
        </div>
      </div>
    </dialog>
  );
}
