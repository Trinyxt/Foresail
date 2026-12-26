import { Archive, CaretDown, ChatCircleDots, GitDiff, Minus, SidebarSimple, Square, TerminalWindow, Trash, X } from "@phosphor-icons/react";
import { desktop, win } from "../lib/native";
import { flush, panesOf, patchThread, togglePanel, toggleTerminal, useStore, usePick, useHeads } from "../lib/store";
import { RenameInput } from "./ThreadMenu";
import { TokenCounter } from "./Usage";
import { IconButton } from "./ui";

export function TopBar() {
  const { view, projects, sidebar, panel, aside, agents, terminals, shells, renaming, menu } = usePick("view", "projects", "sidebar", "panel", "aside", "agents", "terminals", "shells", "renaming", "menu");
  const threads = useHeads();
  const thread = view.page === "thread" ? threads.find((t) => t.id === view.id) : undefined;
  const project = projects.find((p) => p.id === thread?.projectId);

  return (
    <header data-tauri-drag-region className="flex h-[52px] shrink-0 items-center gap-1 pr-2 pl-4">
      {!sidebar && (
        <IconButton label="Show sidebar (Ctrl+B)" className="-ml-2" onClick={() => useStore.setState({ sidebar: true })}>
          <SidebarSimple size={18} />
        </IconButton>
      )}
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-2 px-1">
        {thread && (
          <>
            {renaming?.id === thread.id && renaming.place === "title" ? (
              <RenameInput thread={thread} className="h-8 w-full max-w-[420px] text-[15px] font-semibold" />
            ) : (
              <h1 className="min-w-0">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === thread.id && menu.place === "title"}
                  title="Rename, pin, archive or delete"
                  onClick={(e) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    useStore.setState({ menu: { id: thread.id, x: box.left, y: box.bottom + 4, place: "title" } });
                  }}
                  className="flex h-8 max-w-full items-center gap-1.5 rounded-md px-2 text-[15px] font-semibold transition-colors hover:bg-ink/8 aria-expanded:bg-ink/8"
                >
                  <span className="truncate">{thread.title}</span>
                  <CaretDown size={12} className="shrink-0 text-soft" />
                </button>
              </h1>
            )}
            <span className="pointer-events-none hidden max-w-[45%] shrink-0 truncate text-sm text-soft sm:block">
              {project?.name}
              {thread.branch && ` on ${thread.branch}`}
            </span>
          </>
        )}
      </div>
      {thread && (
        <>
          {/* In split view each chat has its own. */}
          {panesOf(thread.id, threads).length < 2 && <TokenCounter thread={thread} />}
          <IconButton label="Delete chat" onClick={() => useStore.setState({ deleting: [thread.id] })}>
            <Trash size={18} />
          </IconButton>
          <IconButton label={thread.settled ? "Take out of archive" : "Archive"} aria-pressed={thread.settled} onClick={() => patchThread(thread.id, (t) => ({ settled: !t.settled }))}>
            <Archive size={18} weight={thread.settled ? "fill" : "regular"} />
          </IconButton>
          <IconButton label={shells[thread.id] && !terminals[thread.id] ? "Terminal (Ctrl+J), still running" : "Terminal (Ctrl+J)"} aria-pressed={!!terminals[thread.id]} className="relative" onClick={() => toggleTerminal(thread.id)}>
            <TerminalWindow size={18} />
            {shells[thread.id] && !terminals[thread.id] && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-add ring-2 ring-ground" />}
          </IconButton>
          {agents.find((a) => a.id === thread.agentId)?.driver === "claude" && (
            <IconButton label="Side chat" aria-pressed={aside === thread.id} onClick={() => useStore.setState({ aside: aside === thread.id ? null : thread.id })}>
              <ChatCircleDots size={18} />
            </IconButton>
          )}
          <IconButton label="Changes (Ctrl+D)" aria-pressed={panel && aside !== thread.id} onClick={togglePanel}>
            <GitDiff size={18} />
          </IconButton>
        </>
      )}
      {desktop && (
        <div className="ml-2 flex">
          <IconButton label="Minimize" onClick={win.minimize}><Minus size={16} /></IconButton>
          <IconButton label="Maximize" onClick={win.maximize}><Square size={14} /></IconButton>
          <IconButton label="Close" onClick={() => flush().finally(win.close)}><X size={16} /></IconButton>
        </div>
      )}
    </header>
  );
}
