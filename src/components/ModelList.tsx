import { MagnifyingGlass } from "@phosphor-icons/react";
import { Fragment, useState } from "react";
import { AUTO, canAuto } from "../lib/auto";
import { modelsOf } from "../lib/catalog";
import { useStore } from "../lib/store";
import type { Agent, Model } from "../lib/types";
import { Submenu } from "./Submenu";
import { Option } from "./ui";

export function ModelList({ agent, value, automatic, named, onPick }: { agent: Agent; value: string; /** For picking the default itself, where "Default" would mean nothing. */ automatic?: boolean; /** It has to be one model, and not whichever suits. */ named?: boolean; onPick: (model: string) => void }) {
  const catalogs = useStore((s) => s.catalogs);
  const models = modelsOf(agent, catalogs);
  const older = models.filter((m) => m.older);
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (list: Model[], hints: boolean) =>
    list.map((m, i) => (
      <Fragment key={m.id}>
        {m.group && m.group !== list[i - 1]?.group && <p className="px-2.5 pt-3 pb-1 text-[13px] text-soft">{m.group}</p>}
        <Option checked={m.id === value} hint={hints && m.hint} onSelect={() => onPick(m.id)}>{automatic && !m.id ? "Automatic" : m.name}</Option>
      </Fragment>
    ));
  const hits = models.filter((m) => words.every((w) => `${m.name} ${m.id} ${m.group ?? ""}`.toLowerCase().includes(w)));
  const search = models.length > 25 && (
    <label className="sticky -top-1.5 z-10 -mx-1.5 -mt-1.5 mb-1 flex items-center gap-2 border-b border-line bg-raised px-4 text-soft">
      <MagnifyingGlass size={15} />
      <input data-focus aria-label="Find a model" placeholder="Find a model" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (words.length && hits.length) onPick(hits[0].id);
      }} className="h-10 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none select-text" />
    </label>
  );
  if (words.length) {
    return <>{search}{rows(hits, true)}{!hits.length && <p className="px-2.5 py-2 text-sm text-soft">No model matches "{query.trim()}".</p>}</>;
  }
  return (
    <>
      {search}
      {!automatic && !named && canAuto(agent, catalogs) && <Option checked={value === AUTO} hint="The cheapest one that can do the job" onSelect={() => onPick(AUTO)}>Automatic</Option>}
      {rows(models.filter((m) => !m.older), true)}
      {older.length > 0 && <Submenu label="More models" note={older.find((m) => m.id === value)?.name}>{rows(older, false)}</Submenu>}
    </>
  );
}
