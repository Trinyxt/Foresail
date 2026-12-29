import { CaretLeft, CaretRight, Check, GitBranch, ListChecks, Paperclip, TreeStructure, UsersThree, X, type Icon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Option } from "./ui";

/** Ways to work that are off until they're turned on. */
const WAYS = {
  plan: { icon: ListChecks, name: "Plan first", hint: "Agrees on a plan with you before it starts" },
  team: { icon: UsersThree, name: "Team", hint: "One model plans, one codes, one checks" },
  boss: { icon: TreeStructure, name: "Boss", hint: "Splits a big job between other chats" },
  copy: { icon: GitBranch, name: "Separate copy", hint: "Works in a copy, on a new branch" },
} satisfies Record<string, { icon: Icon; name: string; hint: string }>;

export interface Way { id: keyof typeof WAYS; on: boolean; set: (on: boolean) => void }
/** Something with choices of its own, which open in the same menu. */
export interface Page { icon: Icon; name: string; now: string; body: (close: () => void) => ReactNode }

/** What the "+" by the message box opens. */
export function MoreMenu({ close, onAttach, ways, pages }: { close: () => void; onAttach: () => void; ways: Way[]; pages: Page[] }) {
  const [at, setAt] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const was = useRef(at);
  const page = pages.find((p) => p.name === at);
  useEffect(() => {
    if (was.current === at) return;
    // Back on the one it was opened from.
    const from = !at && [...root.current!.querySelectorAll<HTMLElement>("[data-page]")].find((e) => e.dataset.page === was.current)?.querySelector<HTMLElement>("[data-option]");
    was.current = at;
    (from || root.current!.querySelector<HTMLElement>("[data-option][aria-checked=true]") || root.current!.querySelector<HTMLElement>("[data-option]"))?.focus();
  }, [at]);

  if (page)
    return (
      <div ref={root}>
        <div className="mb-1.5 border-b border-line pb-1.5"><Option onSelect={() => setAt(undefined)}><CaretLeft size={14} className="shrink-0" /> {page.name}</Option></div>
        {page.body(close)}
      </div>
    );
  return (
    <div ref={root}>
      <Option onSelect={() => (close(), onAttach())}><Paperclip size={16} className="shrink-0" /> Attach files</Option>
      {ways.length > 0 && <div className="mt-1.5 border-t border-line pt-1.5">
        {ways.map(({ id, on, set }) => {
          const { icon: Icon, name, hint } = WAYS[id];
          return <Option key={id} checked={on} hint={<span className="block pl-6">{hint}</span>} onSelect={() => (set(!on), close())}><Icon size={16} className="shrink-0" /><span className="flex-1">{name}</span>{on && <Check size={14} weight="bold" className="shrink-0" />}</Option>;
        })}
      </div>}
      {pages.length > 0 && <div className="mt-1.5 border-t border-line pt-1.5">
        {pages.map(({ icon: Icon, name, now }) => (
          <div key={name} data-page={name}><Option onSelect={() => setAt(name)}><Icon size={16} className="shrink-0" /><span className="shrink-0">{name}</span><span className="min-w-0 flex-1 truncate text-right font-normal text-soft">{now}</span><CaretRight size={12} className="shrink-0 text-soft" /></Option></div>
        ))}
      </div>}
    </div>
  );
}

/** The ones that are on, each with a way to turn it off again. A team has a button of its own. */
export function WaysOn({ ways }: { ways: Way[] }) {
  return ways.filter((w) => w.on && w.id !== "team").map(({ id, set }) => {
    const { icon: Icon, name, hint } = WAYS[id];
    return (
      <button key={id} type="button" aria-label={`Turn off ${name}`} title={`${hint}. Click to turn off.`} onClick={() => set(false)} className="group/way flex h-8 min-w-0 items-center gap-1.5 rounded-md bg-ink/8 px-2 text-sm whitespace-nowrap transition-colors hover:bg-ink/14">
        <Icon size={16} className="shrink-0" /><span className="truncate @max-md:hidden">{name}</span><X size={11} weight="bold" className="shrink-0 text-soft group-hover/way:text-ink @max-md:hidden" />
      </button>
    );
  });
}
