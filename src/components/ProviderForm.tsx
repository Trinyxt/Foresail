import { useState } from "react";
import { PRESETS, saveProvider, tidyUrl } from "../lib/providers";
import { useStore } from "../lib/store";
import type { Agent, Server } from "../lib/types";
import { DefaultModel } from "./DefaultModel";
import { Field, field } from "./AgentsPage";
import { WirePicker } from "./WirePicker";
import { Button } from "./ui";

const KINDS: { id: Server["kind"]; name: string; hint: string }[] = [
  { id: "anthropic", name: "Like Anthropic", hint: "Runs through Claude Code, with all its tools and permissions." },
  { id: "openai", name: "Like OpenAI", hint: "Runs through Codex. The server has to support OpenAI's Responses API." },
];

/** Adds or changes a service that's used with the person's own key. It's checked before it's kept. */
export function ProviderForm({ agent, isNew, onSave, onCancel, onRemove }: { agent: Agent; isNew?: boolean; onSave: (a: Agent) => void; onCancel: () => void; onRemove?: () => void }) {
  const [a, setA] = useState(agent);
  const [key, setKey] = useState("");
  const [models, setModels] = useState(agent.models.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saved = useStore((s) => s.keys[agent.id] === "ready");
  const found = useStore((s) => s.found);
  const server = a.server!;
  const preset = PRESETS.find((p) => p.url === server.url)?.name ?? "Another";
  const tool = server.kind === "anthropic" ? "claude" : "codex";
  const change = (p: Partial<Agent>) => setA({ ...a, ...p });

  return (
    <form
      className="my-3 space-y-5 rounded-2xl bg-raised p-6 shadow-lift ring-1 ring-line"
      onSubmit={async (e) => {
        e.preventDefault();
        const next: Agent = { ...a, name: a.name.trim(), driver: tool, command: tool, server: { ...server, url: tidyUrl(server.url, server.kind), efforts: server.efforts?.trim() || undefined }, models: models.split(",").map((x) => x.trim()).filter(Boolean) };
        setBusy(true);
        setError("");
        const problem = await saveProvider(next, key);
        setBusy(false);
        if (problem) return setError(problem);
        onSave(next);
      }}
    >
      {isNew && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Provider</legend>
          <div className="flex gap-1 rounded-lg bg-ground p-1">
            {[...PRESETS, { name: "Another", url: "", kind: "anthropic" as const }].map((p) => (
              <button key={p.name} type="button" aria-pressed={preset === p.name} onClick={() => change({ name: p.url ? p.name : "", server: { url: p.url, kind: p.kind } })} className="h-8 flex-1 rounded-md text-sm font-medium text-soft transition-colors hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">{p.name}</button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Name"><input required className={field} value={a.name} onChange={(e) => change({ name: e.target.value })} /></Field>
        <Field label="Server address"><input required spellCheck={false} placeholder="https://api.example.com" className={field} value={server.url} onChange={(e) => change({ server: { ...server, url: e.target.value } })} /></Field>
      </div>
      <Field label="API key" hint={saved ? "Leave empty to keep the saved key." : "Kept in Windows Credential Manager and only sent to this address. A server on your own computer may not need one."}>
        <input autoFocus type="password" autoComplete="off" spellCheck={false} className={field} value={key} onChange={(e) => setKey(e.target.value)} />
      </Field>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">How it works</legend>
        <div className="flex gap-1 rounded-lg bg-ground p-1">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={server.kind === k.id} onClick={() => change({ server: { ...server, kind: k.id } })} className="h-8 flex-1 rounded-md text-sm font-medium text-soft transition-colors hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">{k.name}</button>
          ))}
        </div>
        <p className="mt-1.5 text-[13px] text-soft">{KINDS.find((k) => k.id === server.kind)!.hint}{found[tool] === null && ` ${tool === "claude" ? "Claude Code" : "Codex"} isn't installed yet.`}</p>
      </fieldset>
      <Field label="Models" hint="Found automatically when the server lists them. Add others here, separated by commas.">
        <input spellCheck={false} className={field} value={models} onChange={(e) => setModels(e.target.value)} />
      </Field>
      <Field label="Reasoning levels address (optional)" hint="Where the server lists how hard each model can think. Leave it empty to look in the usual place. Your key only goes along if it's on the same server.">
        <input spellCheck={false} placeholder="https://api.example.com/v1/models/reasoning-efforts" className={field} value={server.efforts ?? ""} onChange={(e) => change({ server: { ...server, efforts: e.target.value } })} />
      </Field>
      {!isNew && <DefaultModel agent={{ ...a, models: models.split(",").map((x) => x.trim()).filter(Boolean) }} onPick={(defaultModel) => change({ defaultModel })} />}
      <WirePicker value={a.color} onPick={(color) => change({ color })} />
      {error && <p role="alert" className="text-sm leading-snug text-cut">{error}</p>}
      <div className="flex gap-2">
        <Button solid type="submit" disabled={busy}>{busy ? "Checking" : isNew ? "Add provider" : "Save changes"}</Button>
        <Button onClick={onCancel}>Cancel</Button>
        {onRemove && <Button className="ml-auto text-cut" onClick={onRemove}>Remove</Button>}
      </div>
    </form>
  );
}
