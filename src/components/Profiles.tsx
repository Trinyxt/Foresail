import { CaretDown, IdentificationCard } from "@phosphor-icons/react";
import { useState } from "react";
import { AUTO, canAuto } from "../lib/auto";
import { allowedEffort, effortName, effortsOf, modelsOf, problemWith, readyAt } from "../lib/catalog";
import { pickProfile, removeProfile, saveProfile } from "../lib/profiles";
import { setDraft, uid, usePick, useStore } from "../lib/store";
import type { Profile } from "../lib/types";
import { Field, field } from "./AgentsPage";
import type { Page } from "./MoreMenu";
import { Select } from "./Select";
import { openSettings } from "./Settings";
import { Button, Dot, Option, Popover } from "./ui";

/** What a profile runs on, in a few words. */
function useSummary() {
  const { agents, catalogs } = usePick("agents", "catalogs");
  return (p: Profile) => {
    const agent = agents.find((a) => a.id === p.agentId);
    const model = p.model === AUTO ? "Automatic" : p.model && (modelsOf(agent, catalogs).find((m) => m.id === p.model)?.name ?? p.model);
    const effort = allowedEffort(p.effort, agent, p.model, catalogs);
    return [agent ? agent.name : "Its agent was removed", model, effort && `${effortName(effort)} effort`].filter(Boolean).join(", ");
  };
}

/** The profiles as choices in a menu. */
export function ProfileOptions({ value, folder, onPick }: { folder?: string; value: string | undefined; onPick: (p: Profile | null) => void }) {
  const { settings, agents, found, keys } = usePick("settings", "agents", "found", "keys");
  const ready = readyAt({ found, keys }, folder);
  const summary = useSummary();
  return settings.profiles.map((p) => {
    const agent = agents.find((a) => a.id === p.agentId);
    const problem = agent ? problemWith(agent, ready) : "Its agent was removed";
    return (
      <Option key={p.id} checked={p.id === value} disabled={!!problem} hint={problem || summary(p)} onSelect={() => onPick(p.id === value ? null : p)}>
        <Dot color={agent?.color ?? "var(--line)"} /> {p.name}
      </Option>
    );
  });
}

function NewChatProfiles({ folder, close }: { folder?: string; close: () => void }) {
  const picked = useStore((s) => s.draft.profileId);
  return (
    <>
      <ProfileOptions folder={folder} value={picked} onPick={(p) => (p ? pickProfile(p) : setDraft({ profileId: undefined }), close())} />
      <div className="mt-1.5 border-t border-line pt-1.5"><Option onSelect={() => (close(), openSettings("Profiles"))}>Manage profiles</Option></div>
    </>
  );
}

/** The same choice, for the menu by the message box. Only there once there are some. */
export const profilePages = (profiles: Profile[], now: string | undefined, folder?: string): Page[] =>
  profiles.length ? [{ icon: IdentificationCard, name: "Profile", now: profiles.find((p) => p.id === now)?.name ?? "None", body: (close) => <NewChatProfiles folder={folder} close={close} /> }] : [];

/** The profile a new chat has, if it has one. */
export function ProfilePicker({ folder }: { folder?: string }) {
  const { settings, draft } = usePick("settings", "draft");
  const now = settings.profiles.find((p) => p.id === draft.profileId);
  if (!now) return null;
  return (
    <Popover label="Profile" up={false} width={290} trigger={<><IdentificationCard size={16} className="shrink-0" /><span className="truncate text-ink">{now.name}</span><CaretDown size={11} className="shrink-0" /></>}>
      {(close) => <NewChatProfiles folder={folder} close={close} />}
    </Popover>
  );
}

export function ProfilesPage() {
  const { settings, draft, agents } = usePick("settings", "draft", "agents");
  const [editing, setEditing] = useState<Profile | null>(null);
  const summary = useSummary();
  const isNew = !!editing && !settings.profiles.some((p) => p.id === editing.id);
  const usual = agents.find((a) => a.id === draft.agentIds[0]) ?? agents[0];
  return (
    <>
      <p className="mb-4 text-sm text-soft">Save an agent, its model and how it should work under one name, like "Reviewer". Then pick it with one click in a new chat, or from the agent's name in one you've started.</p>
      <ul>
        {settings.profiles.map((p) => (
          <li key={p.id}>
            {editing?.id === p.id ? (
              <Editor profile={editing} onDone={() => setEditing(null)} />
            ) : (
              <div className="flex min-h-13 items-center gap-3 py-1.5">
                <Dot color={agents.find((a) => a.id === p.agentId)?.color ?? "var(--line)"} />
                <div className="min-w-0 flex-1 text-sm">
                  <p>{p.name}</p>
                  <p className="truncate text-[13px] text-soft">{summary(p)}</p>
                </div>
                <Button onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>Edit</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {isNew ? <Editor isNew profile={editing} onDone={() => setEditing(null)} /> : <div className="mt-2"><Button solid={!settings.profiles.length} onClick={() => setEditing({ id: uid(), name: "", agentId: usual.id, model: draft.models[usual.id] ?? "", effort: draft.efforts[usual.id] ?? "", instructions: "" })}>Add a profile</Button></div>}
    </>
  );
}

function Editor({ profile, isNew, onDone }: { profile: Profile; isNew?: boolean; onDone: () => void }) {
  const { agents, catalogs } = usePick("agents", "catalogs");
  const others = useStore((s) => s.settings.profiles);
  const [p, setP] = useState(profile);
  const [error, setError] = useState("");
  const change = (d: Partial<Profile>) => setP({ ...p, ...d });
  const agent = agents.find((a) => a.id === p.agentId);
  const models = modelsOf(agent, catalogs);
  const levels = effortsOf(agent, p.model, catalogs);
  return (
    <form
      className="my-3 space-y-5 rounded-xl bg-ground/60 p-5 ring-1 ring-line ring-inset"
      onSubmit={(e) => {
        e.preventDefault();
        const name = p.name.trim();
        if (!name) return setError("Give it a name.");
        if (others.some((o) => o.id !== p.id && o.name.toLowerCase() === name.toLowerCase())) return setError(`There's already a profile called ${name}.`);
        saveProfile({ ...p, name, effort: allowedEffort(p.effort, agent, p.model, catalogs), instructions: p.instructions.trim() });
        onDone();
      }}
    >
      <Field label="Name"><input autoFocus maxLength={40} placeholder="Reviewer" className={field} value={p.name} onChange={(e) => change({ name: e.target.value })} /></Field>
      <div>
        <p className="mb-1.5 text-sm font-medium">Runs on</p>
        <div className="flex gap-2">
          <Select className="w-36" label="Agent" value={p.agentId} choices={[...(agent ? [] : [{ value: p.agentId, name: "Removed agent" }]), ...agents.map((a) => ({ value: a.id, name: a.name }))]} onPick={(agentId) => change({ agentId, model: "", effort: "" })} />
          <Select className="min-w-0 flex-1" label="Model" value={p.model} choices={[...(canAuto(agent, catalogs) ? [{ value: AUTO, name: "Automatic" }] : []), ...(models.some((m) => m.id === p.model) || (p.model === AUTO && canAuto(agent, catalogs)) ? [] : [{ value: p.model, name: p.model || "Default" }]), ...models.map((m) => ({ value: m.id, name: m.name, group: m.group ?? (m.older ? "More models" : undefined) }))]} onPick={(model) => change({ model })} />
          {levels.length > 0 && <Select className="w-36" label="Effort" value={allowedEffort(p.effort, agent, p.model, catalogs)} choices={[{ value: "", name: "Default effort" }, ...levels.map((l) => ({ value: l, name: effortName(l) }))]} onPick={(effort) => change({ effort })} />}
        </div>
      </div>
      <Field label="How it should work" hint="Comes on top of your instructions for every chat. Leave it empty if there's nothing to add.">
        <textarea rows={5} maxLength={10_000} placeholder={"Look for bugs and security problems, not style.\nDon't change any files. Say what to fix, and where."} className={`${field} h-auto resize-none py-2.5 leading-relaxed`} value={p.instructions} onChange={(e) => change({ instructions: e.target.value })} />
      </Field>
      {error && <p role="alert" className="text-sm text-cut">{error}</p>}
      <div className="flex gap-2">
        <Button solid type="submit">{isNew ? "Add profile" : "Save changes"}</Button>
        <Button onClick={onDone}>Cancel</Button>
        {!isNew && <Button className="ml-auto text-cut!" onClick={() => (removeProfile(p.id), onDone())}>Remove</Button>}
      </div>
    </form>
  );
}
