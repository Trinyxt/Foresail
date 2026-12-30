import { X } from "@phosphor-icons/react";
import { AnimatePresence } from "motion/react";
import { autoName } from "../lib/auto";
import { modelsOf } from "../lib/catalog";
import { usualModel } from "../lib/providers";
import { focusPane, leaveSplit, panesOf, useStore, useHeads, usePick } from "../lib/store";
import type { Head } from "../lib/types";
import { hasCopy } from "../lib/versions";
import { ChangesPanel } from "./ChangesPanel";
import { PreviewPanel } from "./PreviewPanel";
import { SideChat } from "./SideChat";
import { SubagentsPanel } from "./SubagentsPanel";
import { Status } from "./Sidebar";
import { Folder } from "./Prose";
import { ThreadView } from "./ThreadView";
import { chatWidth } from "./WidthHandles";
import { TokenCounter } from "./Usage";
import { IconButton } from "./ui";

/** The open thread, with the ones it shares the window with beside it and one panel on the right. */
export function Panes({ id }: { id: string }) {
  const threads = useHeads();
  const panel = useStore((s) => s.panel);
  const aside = useStore((s) => s.aside);
  const subagents = useStore((s) => s.subagents?.threadId);
  const preview = useStore((s) => s.preview);
  const shown = panesOf(id, threads);
  const split = shown.length > 1;
  const thread = threads.find((t) => t.id === id);
  return (
    <div className="flex min-h-0 flex-1">
      {/* In split view the wires run along the top, above the chats. */}
      <div data-panes className="flex min-w-0 flex-1 overflow-x-auto overflow-y-hidden" style={split ? { paddingTop: shown.length * 6 + 8 } : undefined}>
        {(split ? shown.map((t) => t.id) : [id]).map((p, i) => (
          <section key={p} data-pane={p} aria-label={split ? `Chat ${i + 1} of ${shown.length}` : undefined} onPointerDownCapture={() => focusPane(p)} onFocusCapture={() => focusPane(p)} className={`flex min-h-0 flex-1 flex-col ${split ? "min-w-[300px]" : "min-w-0"} ${i ? "border-l border-line" : ""}`}>
            {split && <PaneBar thread={shown[i]} active={p === id} />}
            <Folder.Provider value={shown[i]?.cwd ?? thread?.cwd ?? ""}><ThreadView id={p} active={p === id} split={split} /></Folder.Provider>
          </section>
        ))}
      </div>
      {thread && (
        <Folder.Provider value={thread.cwd}>
        <AnimatePresence key={id} initial={false}>
          {aside === id ? <SideChat key="aside" thread={thread} /> : subagents === id ? <SubagentsPanel key="subagents" thread={thread} /> : preview === id ? <PreviewPanel key="preview" thread={thread} /> : panel && <ChangesPanel key="changes" thread={thread} />}
        </AnimatePresence>
        </Folder.Provider>
      )}
    </div>
  );
}

function PaneBar({ thread, active }: { thread: Head; active: boolean }) {
  const { agents, catalogs, projects } = usePick("agents", "catalogs", "projects");
  const width = useStore((s) => s.settings.chatWidth);
  const agent = agents.find((a) => a.id === thread.agentId);
  const id = thread.model || (agent?.server && usualModel(agent, catalogs));
  const model = thread.auto ? autoName(thread.model, agent, catalogs) : id && (modelsOf(agent, catalogs).find((m) => m.id === id)?.name ?? id);
  return (
    <div className="shrink-0 px-6" style={chatWidth(width)}>
      <div className="mx-auto flex h-10 max-w-(--chat) items-center gap-2 pl-[52px] text-sm">
        <h2 className={`truncate ${active ? "font-semibold" : "font-medium text-soft"}`}>{agent?.name ?? "Removed agent"}</h2>
        <span className="min-w-0 flex-1 truncate text-soft">{model}</span>
        {thread.status !== "idle" && <span className="shrink-0 text-[13px] text-soft"><Status thread={thread} /></span>}
        <div className="shrink-0"><TokenCounter thread={thread} /></div>
        {hasCopy(thread, projects) && <button type="button" title="Compare the versions and bring this one into the project" onClick={() => useStore.setState({ comparing: thread.id })} className="h-7 shrink-0 rounded-md px-2 text-[13px] font-medium hover:bg-ink/8">Keep</button>}
        <IconButton label="Take out of split view" className="-mr-2 size-7!" onClick={() => leaveSplit(thread.id)}><X size={15} /></IconButton>
      </div>
    </div>
  );
}
