import { Check, GitBranch, ListChecks, Paperclip, TreeStructure, UsersThree, X, type Icon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Submenu } from "./Submenu";
import { Option } from "./ui";

/** Ways to work that are off until they're turned on. */
const WAYS = {
  plan: { icon: ListChecks, name: "Plan first", hint: "Agrees on a plan with you before it starts" },
  team: { icon: UsersThree, name: "Team", hint: "One model plans, one codes, one checks" },
  boss: { icon: TreeStructure, name: "Boss", hint: "Splits a big job between other chats" },
  copy: { icon: GitBranch, name: "Separate copy", hint: "Works in a copy, on a new branch" },
} satisfies Record<string, { icon: Icon; name: string; hint: string }>;

export interface Way { id: keyof typeof WAYS; on: boolean; set: (on: boolean) => void }
/** Something with choices of its own, which open in a menu beside this one. */
export interface Page { icon: Icon; name: string; now: string; width?: number; body: (close: () => void) => ReactNode }

/** What the "+" by the message box opens. */
export function MoreMenu({ close, onAttach, ways, pages }: { close: () => void; onAttach: () => void; ways: Way[]; pages: Page[] }) {
  return (
    <div>
      <Option onSelect={() => (close(), onAttach())}><Paperclip size={16} className="shrink-0" /> Attach files</Option>
      {ways.length > 0 && <div className="mt-1.5 border-t border-line pt-1.5">
        {ways.map(({ id, on, set }) => {
          const { icon: Icon, name, hint } = WAYS[id];
          return <Option key={id} checked={on} hint={<span className="block pl-6">{hint}</span>} onSelect={() => (set(!on), close())}><Icon size={16} className="shrink-0" /><span className="flex-1">{name}</span>{on && <Check size={14} weight="bold" className="shrink-0" />}</Option>;
        })}
      </div>}
      {pages.length > 0 && <div className="mt-1.5 border-t border-line pt-1.5">
        {pages.map(({ icon: Icon, name, now, width = 290, body }) => <Submenu key={name} label={name} icon={<Icon size={16} className="-mr-0.5" />} note={now} width={width}>{body(close)}</Submenu>)}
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
