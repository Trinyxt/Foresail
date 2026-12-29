import { CaretDown, Desktop, GearSix, HardDrives, Plus } from "@phosphor-icons/react";
import { nameOf } from "../lib/hosts";
import { placeOf } from "../lib/places";
import { addItem, pickProject, uid, useStore, type Placing } from "../lib/store";
import type { Head } from "../lib/types";
import { moveChat } from "../lib/workflows";
import type { Page } from "./MoreMenu";
import { Option, Popover } from "./ui";

const place = (placing: Placing) => useStore.setState({ placing });

interface Runs { host?: string; /** Why it can't change now. */ note?: string; threadId?: string; /** Nothing for this PC. */ onPick: (host?: string) => void }

/** Which computer the agents work on. It only takes up room when that isn't this one. */
export function RunsOn({ up, ...runs }: Runs & { up?: boolean }) {
  const known = useStore((s) => s.settings.sshHosts) ?? [];
  if (!runs.host) return null;
  return (
    <Popover label="Runs on" up={up} width={290} trigger={<><HardDrives size={16} className="shrink-0" /><span className="max-w-40 truncate @max-md:hidden">{nameOf(runs.host, known)}</span><CaretDown size={11} className="shrink-0 @max-md:hidden" /></>}>
      {(close) => <Computers {...runs} close={close} />}
    </Popover>
  );
}

/** The same choice, for the menu by the message box. */
export const runsOnPage = (runs: Runs): Page => ({ icon: runs.host ? HardDrives : Desktop, name: "Runs on", now: runs.host ? nameOf(runs.host, useStore.getState().settings.sshHosts ?? []) : "This PC", body: (close) => <Computers {...runs} close={close} /> });

function Computers({ host, note, threadId, onPick, close }: Runs & { close: () => void }) {
  const known = useStore((s) => s.settings.sshHosts) ?? [];
  // One that was taken off the list can still have chats.
  const all = host && !known.some((h) => h.host === host) ? [...known, { host, name: "" }] : known;
  return (
    <>
      <Option checked={!host} disabled={!!note} onSelect={() => (close(), onPick())}><Desktop size={16} /> This PC</Option>
      {all.map((h) => (
        <div key={h.host} className="relative">
          <Option checked={h.host === host} disabled={!!note} onSelect={() => (close(), onPick(h.host))} hint={h.name && <span className="block truncate pr-9 pl-6">{h.host}</span>}><HardDrives size={16} className="shrink-0" /><span className="truncate pr-9">{h.name || h.host}</span></Option>
          <button type="button" data-option aria-label={`Settings for ${h.name || h.host}`} title="Connection settings" onClick={() => (close(), place({ host: h.host, edit: true }))} className="absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded-md text-soft hover:bg-ink/8 hover:text-ink focus:bg-ink/8"><GearSix size={15} /></button>
        </div>
      ))}
      <div className="mt-1.5 border-t border-line pt-1.5">
        <Option disabled={!!note} onSelect={() => (close(), place({ threadId }))}><Plus size={16} /> Add SSH connection</Option>
        {(note || threadId) && <p className="px-2.5 pt-1 pb-1.5 text-[13px] leading-snug text-soft">{note ?? "The chat moves and the agent is told the conversation so far. Files stay where they are."}</p>}
      </div>
    </>
  );
}

/** The same for a chat that has started, which moves there. */
export function chatRuns(thread: Head, busy: boolean): Runs {
  const host = placeOf(thread.cwd)?.host;
  const pick = async (to?: string) => {
    if (to) return place({ host: to, threadId: thread.id });
    const project = host && (await pickProject());
    if (project) await moveChat(thread.id, project).catch((e) => addItem(thread.id, { kind: "error", id: uid(), text: String(e instanceof Error ? e.message : e) }));
  };
  return { host, threadId: thread.id, note: busy ? "You can move the chat once the agent is done." : undefined, onPick: pick };
}
