import { useState, type ReactNode } from "react";
import { modelsOf, problemWith } from "../lib/catalog";
import { findAgents } from "../lib/models";
import { uid, useStore, usePick } from "../lib/store";
import { WIRE_COLORS, type Agent, type Driver } from "../lib/types";
import { PRESETS, removeProvider } from "../lib/providers";
import { ProviderAdded } from "./DefaultModel";
import { ProviderForm } from "./ProviderForm";
import { Button } from "./ui";

const DRIVERS: { id: Driver; name: string; hint: string }[] = [
  { id: "text", name: "Plain text", hint: "Shows whatever the command prints. Works with almost anything." },
  { id: "claude", name: "Claude Code", hint: "For Claude Code itself, or a command that takes the same options." },
  { id: "codex", name: "Codex", hint: "For Codex itself, or a command that takes the same options." },
];

const blank = (used: string[]): Agent => ({ id: "", name: "", color: WIRE_COLORS.find((c) => !used.includes(c)) ?? WIRE_COLORS[0], driver: "text", command: "", args: [], models: [] });

export function AgentsPage() {
  const { agents, found, catalogs, keys } = usePick("agents", "found", "catalogs", "keys");
  const problem = (a: Agent) => problemWith(a, { found, keys });
  const [checking, setChecking] = useState(false);
  const [editing, setEditing] = useState<Agent | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const fresh = agents.find((a) => a.id === added);

  const save = (a: Agent) => {
    useStore.setState((s) => ({ agents: s.agents.some((x) => x.id === a.id) ? s.agents.map((x) => (x.id === a.id ? a : x)) : [...s.agents, { ...a, id: a.id || uid() }] }));
    setEditing(null);
    findAgents();
  };
  const remove = (id: string) => {
    if (agents.find((a) => a.id === id)?.server) removeProvider(id);
    useStore.setState((s) => ({ agents: s.agents.filter((a) => a.id !== id) }));
    setEditing(null);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-8">
      <div className="mx-auto max-w-[720px] pt-10 pb-20">
        <h1 className="text-[2.75rem] leading-none font-light tracking-[-0.04em]">Agents</h1>
        <p className="mt-4 max-w-[52ch] text-soft">Each one runs on this computer with your own sign-in or API key. Anything you can start from a terminal can be an agent.</p>
        <ul className="mt-10">
          {agents.map((a) => (
            <li key={a.id}>
              {editing?.id === a.id && editing.server ? (
                <ProviderForm agent={editing} onSave={save} onCancel={() => setEditing(null)} onRemove={agents.length > 1 ? () => remove(a.id) : undefined} />
              ) : editing?.id === a.id ? (
                <Editor agent={editing} onSave={save} onCancel={() => setEditing(null)} onRemove={agents.length > 1 ? () => remove(a.id) : undefined} />
              ) : (
                <div className="flex h-[72px] items-center gap-4">
                  <svg aria-hidden width={72} height={16} className="shrink-0">
                    <path d="M2 8 H56" className="wire" stroke={a.color} strokeDasharray={problem(a) ? "2 8" : undefined} />
                    <rect x={56} y={1} width={14} height={14} rx={3.5} fill={problem(a) ? "var(--line)" : "var(--ink)"} />
                  </svg>
                  <div className="min-w-0 flex-1">
                    <p className="text-[17px] font-semibold tracking-tight">{a.name}</p>
                    <p className="truncate text-sm text-soft">{a.server ? [problem(a), a.server.url.replace(/^https?:\/\//, "")].filter(Boolean).join(". ") : found[a.command] === undefined ? "Checking" : (found[a.command] ?? `Not installed. Looked for "${a.command}" on your PATH.`)}</p>
                  </div>
                  {catalogs[a.id] && found[a.command] && !problem(a) && (
                    <p className="shrink-0 text-right text-sm text-soft">
                      {catalogs[a.id].plan && <span className="block font-medium text-ink">{catalogs[a.id].plan}</span>}
                      {modelsOf(a, catalogs).filter((m) => m.id).length} models
                    </p>
                  )}
                  <Button onClick={() => setEditing(a)} aria-label={`Edit ${a.name}`}>Edit</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {fresh && !editing ? (
          <ProviderAdded agent={fresh} onPick={(defaultModel) => useStore.setState((s) => ({ agents: s.agents.map((a) => (a.id === added ? { ...a, defaultModel } : a)) }))} onDone={() => setAdded(null)} />
        ) : editing?.server && !agents.some((a) => a.id === editing.id) ? (
          <ProviderForm isNew agent={editing} onSave={(a) => (save(a), setAdded(a.id))} onCancel={() => (removeProvider(editing.id), setEditing(null))} />
        ) : editing && !editing.id ? (
          <Editor agent={editing} onSave={save} onCancel={() => setEditing(null)} />
        ) : (
          <div className="mt-6 flex gap-2">
            <Button solid onClick={() => setEditing({ ...blank(agents.map((a) => a.color)), id: uid(), name: PRESETS[0].name, server: { url: PRESETS[0].url, kind: PRESETS[0].kind } })}>Add a provider with your key</Button>
            <Button onClick={() => setEditing(blank(agents.map((a) => a.color)))}>Add an agent</Button>
            <Button disabled={checking} onClick={() => (setChecking(true), findAgents().finally(() => setChecking(false)))}>{checking ? "Checking" : "Check again"}</Button>
          </div>
        )}
      </div>
    </div>
  );
}

export const field = "h-10 w-full rounded-lg bg-ground px-3 text-sm ring-1 ring-line ring-inset select-text focus:ring-ink/50";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[13px] leading-snug text-soft">{hint}</span>}
    </label>
  );
}

export function WirePicker({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Wire colour</legend>
      <div className="flex gap-2">
        {WIRE_COLORS.map((c) => (
          <button key={c} type="button" aria-label={c} aria-pressed={value === c} onClick={() => onPick(c)} className="grid h-8 flex-1 place-items-center rounded-md hover:bg-ink/6 aria-pressed:bg-ink/12">
            <span className="h-[3px] w-3/4 rounded-full" style={{ background: c }} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Editor({ agent, onSave, onCancel, onRemove }: { agent: Agent; onSave: (a: Agent) => void; onCancel: () => void; onRemove?: () => void }) {
  const [a, setA] = useState(agent);
  const [args, setArgs] = useState(agent.args.join("\n"));
  const [models, setModels] = useState(agent.models.join(", "));
  const change = (p: Partial<Agent>) => setA({ ...a, ...p });
  return (
    <form
      className="my-3 space-y-5 rounded-2xl bg-raised p-6 shadow-lift ring-1 ring-line"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...a, name: a.name.trim(), command: a.command.trim(), args: args.split("\n").map((x) => x.trim()).filter(Boolean), models: models.split(",").map((x) => x.trim()).filter(Boolean) });
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Name"><input autoFocus required className={field} value={a.name} onChange={(e) => change({ name: e.target.value })} /></Field>
        <Field label="Command"><input required spellCheck={false} placeholder="aider" className={`${field} font-mono`} value={a.command} onChange={(e) => change({ command: e.target.value })} /></Field>
      </div>
      <WirePicker value={a.color} onPick={(color) => change({ color })} />
      <fieldset>
        <legend className="mb-2 text-sm font-medium">How it talks</legend>
        <div className="flex gap-1 rounded-lg bg-ground p-1">
          {DRIVERS.map((d) => (
            <button key={d.id} type="button" aria-pressed={a.driver === d.id} onClick={() => change({ driver: d.id })} className="h-8 flex-1 rounded-md text-sm font-medium text-soft transition-colors hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">{d.name}</button>
          ))}
        </div>
        <p className="mt-1.5 text-[13px] text-soft">{DRIVERS.find((d) => d.id === a.driver)!.hint}</p>
      </fieldset>
      <Field label="Options, one per line" hint={a.driver === "text" ? <>Put {"{prompt}"} where your message goes. Leave it out to send the message to standard input.</> : "Added before the ones the app sets itself."}>
        <textarea rows={3} spellCheck={false} className={`${field} h-auto py-2.5 font-mono leading-relaxed`} value={args} onChange={(e) => setArgs(e.target.value)} />
      </Field>
      <Field label={a.driver === "text" ? "Models to choose from" : "Extra models"} hint={a.driver === "text" ? "Separate with commas. The chosen one replaces {model} in the options." : "The agent reports its own models. Add any it leaves out, separated by commas."}>
        <input spellCheck={false} className={field} value={models} onChange={(e) => setModels(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button solid type="submit">{agent.id ? "Save changes" : "Add agent"}</Button>
        <Button onClick={onCancel}>Cancel</Button>
        {onRemove && <Button className="ml-auto text-cut" onClick={onRemove}>Remove</Button>}
      </div>
    </form>
  );
}
