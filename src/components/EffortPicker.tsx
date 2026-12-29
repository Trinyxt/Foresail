import { CaretDown } from "@phosphor-icons/react";
import { allowedEffort, effortName, effortsOf } from "../lib/catalog";
import { useStore } from "../lib/store";
import type { Agent } from "../lib/types";
import { Option, Popover } from "./ui";

/** One bar per level the model allows, filled up to the chosen one. */
function Bars({ level, of }: { level: number; of: number }) {
  return (
    <svg aria-hidden width={of * 4 - 1.5} height={12} className="shrink-0">
      {Array.from({ length: of }, (_, i) => {
        const h = 4 + (8 * i) / Math.max(of - 1, 1);
        return <rect key={i} x={i * 4} y={12 - h} width={2.5} height={h} rx={1} fill="currentColor" opacity={i < level ? 1 : 0.28} />;
      })}
    </svg>
  );
}

/** Shows nothing for models without effort levels. */
export function EffortPicker({ agent, model, value, onPick, align }: { agent: Agent | undefined; model: string; value: string | undefined; onPick: (effort: string) => void; align?: "left" | "right" }) {
  const catalogs = useStore((s) => s.catalogs);
  const levels = effortsOf(agent, model, catalogs);
  if (!levels.length) return null;
  const effort = allowedEffort(value, agent, model, catalogs);
  return (
    <Popover
      label={`Effort for ${agent!.name}`}
      width={220}
      align={align}
      trigger={<><Bars level={levels.indexOf(effort) + 1} of={levels.length} /><span className="truncate @max-md:hidden">{effort ? effortName(effort) : "Default effort"}</span><CaretDown size={11} className="shrink-0 @max-md:hidden" /></>}
    >
      {(close) => (
        <>
          <Option checked={!effort} hint="The model's own setting" onSelect={() => (onPick(""), close())}>Default effort</Option>
          {levels.map((l, i) => (
            <Option key={l} checked={l === effort} onSelect={() => (onPick(l), close())}>
              <span className="flex-1">{effortName(l)}</span>
              <Bars level={i + 1} of={levels.length} />
            </Option>
          ))}
          <p className="mx-2.5 mt-1.5 border-t border-line pt-2 pb-1 text-[13px] leading-snug text-soft">Higher effort thinks longer and uses up your limits faster.</p>
        </>
      )}
    </Popover>
  );
}
