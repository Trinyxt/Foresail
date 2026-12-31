import { Archive, CaretDown, CaretRight, Gauge, MagnifyingGlass, Plus, PushPin } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { Chat } from "./Chat";
import { usePhone, type ChatRow } from "./link";
import { NewChat } from "./NewChat";
import { Helper, Helpers } from "./Helpers";
import { Archived, Changes, Find, Side, Usage } from "./pages";
import { ago, go, IconButton, useCan, useColor, usePlace, watchBack, when } from "./parts";

export function App() {
  const link = usePhone((s) => s.link);
  const list = usePhone((s) => s.list);
  const place = usePlace((s) => s.place);
  useEffect(watchBack, []);

  if (link === "none" || link === "removed")
    return (
      <Notice title={link === "none" ? "Add this phone from your PC" : "This phone isn't connected any more"}>
        {link === "removed" && <p className="mb-3">It was removed on the PC, or its code had run out or been used.</p>}
        <ol className="list-decimal space-y-2 pl-5">
          <li>Open Foresail on your PC</li>
          <li>Go to Settings, then Remote</li>
          <li>Choose Add a phone, and scan the code with this phone's camera</li>
        </ol>
      </Notice>
    );
  if (!list) return <Notice title={link === "away" ? "Your PC isn't reachable" : "Connecting to your PC"}>{link === "away" ? "Check that it's on and Foresail is open. This page connects by itself when it is." : "This takes a moment."}</Notice>;
  return (
    <div className="flex h-full flex-col">
      {link !== "ready" && (
        <p role="status" className="bg-ink px-5 pt-[max(8px,env(safe-area-inset-top))] pb-2 text-sm font-medium text-ground">
          {link === "away" ? "Your PC isn't reachable. Is Foresail open on it?" : "Reconnecting"}
        </p>
      )}
      {place.at === "list" && <Chats />}
      {place.at === "new" && <NewChat />}
      {place.at === "find" && <Find />}
      {place.at === "archived" && <Archived />}
      {place.at === "usage" && <Usage />}
      {place.at === "chat" && <Chat key={place.id} id={place.id} />}
      {place.at === "changes" && <Changes key={place.id} id={place.id} />}
      {place.at === "helpers" && <Helpers key={place.id} id={place.id} />}
      {place.at === "helper" && <Helper key={place.item} id={place.id} item={place.item} />}
      {place.at === "side" && <Side key={place.id} id={place.id} />}
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex h-full flex-col justify-end px-6 pb-[max(48px,env(safe-area-inset-bottom))]">
      <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance">{title}</h1>
      <div className="mt-4 leading-relaxed text-soft">{children}</div>
    </main>
  );
}

/* ---- Every chat ---- */

const CLOSED = "foresail closed";
const readClosed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(CLOSED) ?? "[]");
  } catch {
    return [];
  }
};

function Chats() {
  const { chats, folders = [] } = usePhone((s) => s.list!);
  const can = useCan();
  const [closed, setClosed] = useState(readClosed);
  const fold = (id: string) => {
    const now = closed.includes(id) ? closed.filter((c) => c !== id) : [...closed, id];
    localStorage.setItem(CLOSED, JSON.stringify(now));
    setClosed(now);
  };
  const asking = chats.filter((c) => c.status === "waiting");
  const rest = chats.filter((c) => c.status !== "waiting");
  const tops = rest.filter((c) => !rest.some((p) => p.id === c.parentId));
  const rows = (some: ChatRow[], under?: string) => <ul>{some.map((c) => <Family key={c.id} chat={c} under={under} kids={rest.filter((k) => k.parentId === c.id)} />)}</ul>;
  const pinned = tops.filter((c) => c.pinned);
  const loose = tops.filter((c) => !c.pinned && !folders.some((f) => f.id === c.folder));
  const filled = folders.flatMap((f) => {
    const inside = tops.filter((c) => !c.pinned && c.folder === f.id);
    return inside.length ? [{ ...f, inside }] : [];
  });
  return (
    <>
      <main className="min-h-0 flex-1 overflow-y-auto px-3 pt-[max(14px,env(safe-area-inset-top))] pb-28">
        <div className="flex items-center pb-2 pl-2">
          <h1 className="flex-1 text-3xl font-semibold tracking-tight">Chats</h1>
          {can && <IconButton label="Usage" onClick={() => go({ at: "usage" })}><Gauge size={22} /></IconButton>}
          {can && <IconButton label="Search" onClick={() => go({ at: "find" })}><MagnifyingGlass size={22} /></IconButton>}
        </div>
        {asking.length > 0 && <Section title="Waiting for you"><ul>{asking.map((c) => <li key={c.id}><Row chat={c} /></li>)}</ul></Section>}
        {pinned.length > 0 && <Section title="Pinned">{rows(pinned)}</Section>}
        {filled.map((f) => <Section key={f.id} title={f.name} open={!closed.includes(f.id)} fold={() => fold(f.id)} busy={f.inside.some((c) => c.status === "working")}>{rows(f.inside, f.name)}</Section>)}
        {loose.length > 0 && (filled.length || pinned.length || asking.length ? <Section title={filled.length ? "No folder" : "Other chats"}>{rows(loose)}</Section> : rows(loose))}
        {!chats.length && <p className="px-2 text-soft">No chats yet. Start one and it runs on your PC.</p>}
        {can && <button type="button" onClick={() => go({ at: "archived" })} className="mt-2 flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-soft active:bg-ink/8"><Archive size={18} /> Archived chats</button>}
      </main>
      <button type="button" onClick={() => go({ at: "new" })} className="fixed right-5 bottom-[max(20px,env(safe-area-inset-bottom))] flex h-13 items-center gap-2 rounded-xl bg-ink pr-5 pl-4 font-semibold text-ground shadow-lift active:opacity-80"><Plus size={18} weight="bold" /> New chat</button>
    </>
  );
}

function Section({ title, open = true, fold, busy, children }: { title: string; open?: boolean; fold?: () => void; busy?: boolean; children: ReactNode }) {
  const heading = "text-sm font-semibold text-soft";
  return (
    <section aria-label={title} className="mb-3">
      {fold ? (
        <h2><button type="button" aria-expanded={open} onClick={fold} className={`flex min-h-10 w-full items-center gap-1.5 rounded-lg px-2 text-left active:bg-ink/8 ${heading}`}><span className="truncate">{title}</span>{open ? <CaretDown size={12} weight="bold" /> : <CaretRight size={12} weight="bold" />}{!open && busy && <span className="ml-auto font-medium text-ink">Working</span>}</button></h2>
      ) : <h2 className={`px-2 py-1.5 ${heading}`}>{title}</h2>}
      {open && children}
    </section>
  );
}

/** A chat with its subchats, which stay folded up unless one of them is at work. */
function Family({ chat, kids, under }: { chat: ChatRow; kids: ChatRow[]; under?: string }) {
  const [open, setOpen] = useState<boolean>();
  const busy = kids.filter((k) => k.status === "working").length;
  const shown = open ?? busy > 0;
  return (
    <li>
      <Row chat={chat} under={under} />
      {kids.length > 0 && (
        <div className="ml-6">
          <button type="button" aria-expanded={shown} onClick={() => setOpen(!shown)} className="flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-soft active:bg-ink/8">{shown ? <CaretDown size={12} weight="bold" /> : <CaretRight size={12} weight="bold" />}{kids.length} {kids.length === 1 ? "subchat" : "subchats"}{busy > 0 && !shown && `, ${busy} working`}</button>
          {shown && <ul>{kids.map((k) => <li key={k.id}><Row chat={k} under={chat.project} /></li>)}</ul>}
        </div>
      )}
    </li>
  );
}

export function Row({ chat, under }: { chat: ChatRow; /** What it's listed under, so that isn't said twice. */ under?: string }) {
  const color = useColor(chat.agentId);
  const working = chat.status === "working";
  const project = chat.project === under ? "" : chat.project;
  const held = chat.until ? `Waits for its limit until ${when(chat.until)}` : chat.capped ? "Reached its token limit" : "";
  const state = { working: "Working", waiting: "Needs an answer", failed: held || "Stopped with a problem", idle: held || (chat.unread ? "Finished" : "") }[chat.status];
  return (
    <button type="button" onClick={() => go({ at: "chat", id: chat.id })} className="flex min-h-16 w-full items-center gap-3 rounded-lg px-2 py-2 text-left active:bg-ink/8">
      <span aria-hidden className={`h-9 w-[3px] shrink-0 rounded-full ${working ? "animate-pulse" : ""}`} style={{ background: color }} />
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-1 leading-snug ${chat.unread || chat.status === "waiting" ? "font-semibold" : ""}`}>{chat.title}</span>
        <span className="line-clamp-1 text-sm text-soft">{state && <span className={chat.status === "failed" && !held ? "text-cut" : "font-medium text-ink"}>{state}</span>}{state && project && ", "}{project || (!state && !chat.project && "No folder")}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-sm text-soft tabular-nums">{chat.pinned && <PushPin size={13} weight="fill" aria-label="Pinned" />}{ago(chat.updatedAt)}</span>
    </button>
  );
}
