import { useState } from "react";
import { effortName } from "../lib/plain";
import { MODES, type Mode } from "../lib/types";
import type { ModelRow } from "../lib/wire";
import { Box } from "./Box";
import { ask, usePhone } from "./link";
import { go, Pick, Problem, said, Switch, Top, useCan } from "./parts";

export function NewChat() {
  const can = useCan();
  const { agents, projects, usual } = usePhone((s) => s.list!);
  const ready = agents.filter((a) => a.ready);
  const [agentId, setAgent] = useState(ready.some((a) => a.id === usual.agentId) ? usual.agentId : (ready[0]?.id ?? ""));
  const [projectId, setProject] = useState(projects.some((p) => p.id === usual.projectId) ? usual.projectId : "");
  const offer = usePhone((s) => s.models[agentId]);
  // Kept for each agent, so looking at another one doesn't lose it.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const model = offer && (offer.models.some((m) => m.id === picked[agentId]) ? picked[agentId] : offer.usual);
  const efforts = offer?.models.find((m) => m.id === model)?.efforts ?? [];
  const [wanted, setEffort] = useState<string>();
  const effort = [wanted, offer?.effort].find((e) => e === "" || (e && efforts.includes(e))) ?? "";
  const [mode, setMode] = useState<Mode>(usual.mode);
  const [plan, setPlan] = useState(false);
  const [apart, setApart] = useState(false);
  const [error, setError] = useState("");
  const start = async (text: string, files: string[]) => {
    setError("");
    try {
      const id = await ask({ t: "new", text, agentId, projectId, model, ...(can && { effort, mode, plan, worktree: apart && !!projectId, files }) });
      if (id) go({ at: "chat", id }, true);
    } catch (e) {
      setError(said(e));
      throw e;
    }
  };
  return (
    <>
      <Top title="New chat" />
      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5">
        {ready.length ? (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Agent</legend>
            <div className="flex flex-wrap gap-2">
              {ready.map((a) => (
                <button key={a.id} type="button" aria-pressed={a.id === agentId} onClick={() => setAgent(a.id)} className="flex h-11 items-center gap-2 rounded-lg px-4 font-medium ring-1 ring-line ring-inset aria-pressed:bg-ink aria-pressed:text-ground">
                  <span aria-hidden className="h-3.5 w-[3px] rounded-full" style={{ background: a.color }} />{a.name}
                </button>
              ))}
            </div>
          </fieldset>
        ) : <p className="text-cut">No agent is ready on your PC. Open Agents in Foresail there.</p>}
        {offer && model !== undefined && <Models models={offer.models} value={model} onPick={(m) => setPicked({ ...picked, [agentId]: m })} />}
        {can && <Efforts efforts={efforts} value={effort} onPick={setEffort} />}
        <Pick label="Project" value={projectId} onPick={setProject}>
          <option value="">No folder</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Pick>
        {can ? (
          <>
            <Permission value={mode} onPick={setMode} />
            <Switch label="Plan first" hint="Agrees on a plan before it changes anything" on={plan} onChange={setPlan} />
            {projectId && <Switch label="Separate copy" hint="Leaves your project as it is" on={apart} onChange={setApart} />}
          </>
        ) : <p className="text-sm text-soft">{MODES.find((m) => m.id === usual.mode)?.hint}. Update Foresail on your PC to change that here.</p>}
        <Problem>{error}</Problem>
      </main>
      <Box placeholder="What should it do?" send={start} blocked={!agentId} focus={!can} />
      <div className="h-[max(12px,env(safe-area-inset-bottom))] shrink-0" />
    </>
  );
}

/** Under who makes them, with older ones last. */
function sorted(models: ModelRow[]) {
  const groups = new Map<string, ModelRow[]>();
  for (const m of [...models.filter((m) => !m.older), ...models.filter((m) => m.older)]) {
    const group = m.older ? "More models" : (m.group ?? "");
    groups.set(group, [...(groups.get(group) ?? []), m]);
  }
  return [...groups];
}

export function Models({ models, value, onPick, disabled }: { models: ModelRow[]; value: string; onPick: (model: string) => void; disabled?: boolean }) {
  return (
    <Pick label="Model" value={value} onPick={onPick} disabled={disabled}>
      {!models.some((m) => m.id === value) && <option value={value}>{value === "auto" ? "Automatic" : value || "Default"}</option>}
      {sorted(models).map(([group, some]) => {
        const options = some.map((m) => <option key={m.id} value={m.id}>{m.name}</option>);
        return group ? <optgroup key={group} label={group}>{options}</optgroup> : options;
      })}
    </Pick>
  );
}

export function Efforts({ efforts, value, onPick, disabled }: { efforts: string[]; value: string; onPick: (effort: string) => void; disabled?: boolean }) {
  if (!efforts.length) return null;
  return (
    <Pick label="Effort" value={value} onPick={onPick} disabled={disabled}>
      <option value="">Default</option>
      {efforts.map((e) => <option key={e} value={e}>{effortName(e)}</option>)}
    </Pick>
  );
}

export function Permission({ value, onPick, disabled }: { value: Mode; onPick: (mode: Mode) => void; disabled?: boolean }) {
  return (
    <div>
      <Pick label="Permissions" value={value} onPick={(m) => onPick(m as Mode)} disabled={disabled}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Pick>
      <p className="mt-1.5 text-sm text-soft">{MODES.find((m) => m.id === value)?.hint}</p>
    </div>
  );
}
