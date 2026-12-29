import { CaretDown, UsersThree } from "@phosphor-icons/react";
import { allowedEffort, problemWith, effortName, effortsOf, modelsOf } from "../lib/catalog";
import { setSettings, usePick } from "../lib/store";
import { canTeam, ROLES, roleAgent } from "../lib/team";
import type { TeamRole } from "../lib/types";
import { Select } from "./Select";
import { Popover, Switch } from "./ui";

/** Which model does each job. The same for every thread. */
export function TeamRoles() {
  const { settings, agents, catalogs, found, keys } = usePick("settings", "agents", "catalogs", "found", "keys");
  const { team } = settings;
  const able = agents.filter((a) => canTeam(a) && ((found[a.command] && !problemWith(a, { found, keys })) || ROLES.some((r) => roleAgent(team, r.id, agents)?.id === a.id)));
  const missing = agents.filter((a) => canTeam(a) && found[a.command] === null && !able.includes(a));
  const models = [false, true].flatMap((older) =>
    able.flatMap((a) =>
      modelsOf(a, catalogs)
        .filter((m) => !!m.older === older)
        .map((m) => ({ value: `${a.id}|${m.id}`, name: m.id ? m.name : `${a.name}'s default`, group: [a.name, m.group !== a.name && m.group, older && "more models"].filter(Boolean).join(", ") })),
    ),
  );
  const set = (role: TeamRole, change: Partial<{ agentId: string; model: string; effort: string }>) => setSettings({ team: { ...team, [role]: { ...team[role], ...change } } });
  return (
    <div className="space-y-3">
      {ROLES.map(({ id, name, hint }) => {
        const { model, effort } = team[id];
        const agent = roleAgent(team, id, agents);
        const levels = effortsOf(agent, model, catalogs);
        const known = modelsOf(agent, catalogs).some((m) => m.id === model);
        return (
          <div key={id}>
            <p className="mb-1.5 text-sm"><span className="font-medium">{name}</span> <span className="text-[13px] text-soft">{hint}</span></p>
            <div className="flex gap-2">
              <Select
                className="flex-1"
                label={`Model that ${name.toLowerCase()}`}
                value={`${agent?.id}|${model}`}
                choices={[...(known ? [] : [{ value: `${agent?.id}|${model}`, name: model }]), ...models]}
                onPick={(picked) => {
                  const [agentId, ...rest] = picked.split("|");
                  set(id, { agentId, model: rest.join("|") });
                }}
              />
              {levels.length > 0 && (
                <Select
                  className="w-34"
                  label={`Effort when it ${name.toLowerCase()}`}
                  value={allowedEffort(effort, agent, model, catalogs)}
                  choices={[{ value: "", name: "Default effort" }, ...levels.map((l) => ({ value: l, name: effortName(l) }))]}
                  onPick={(picked) => set(id, { effort: picked })}
                />
              )}
            </div>
          </div>
        );
      })}
      {missing.map((a) => <p key={a.id} className="text-[13px] leading-snug text-soft">{a.name} can join once it's installed. Foresail looks for "{a.command}".</p>)}
      <div className="flex items-center gap-3 border-t border-line pt-3 text-sm">
        <span className="flex-1">If the check finds problems</span>
        <Select
          className="w-42"
          label="If the check finds problems"
          value={team.fixes}
          choices={[{ value: 0, name: "Just tell me" }, { value: 1, name: "Fix once" }, { value: 2, name: "Fix up to twice" }, { value: 3, name: "Fix up to 3 times" }]}
          onPick={(fixes) => setSettings({ team: { ...team, fixes } })}
        />
      </div>
    </div>
  );
}

/** Only there while the chat has a team. It's turned on from the menu by the message box. */
export function TeamPicker({ on, onChange, up = true }: { on: boolean; onChange: (on: boolean) => void; up?: boolean }) {
  return (
    <Popover label="Team" up={up} width={340} trigger={<span className="-mx-2 flex h-8 min-w-0 items-center gap-1.5 rounded-md bg-ink/8 px-2 text-ink"><UsersThree size={16} className="shrink-0" /><span className="truncate @max-md:hidden">Team</span><CaretDown size={11} className="shrink-0 text-soft @max-md:hidden" /></span>}>
      {() => (
        <div className="p-2">
          <div className="mb-3 flex items-center gap-4 border-b border-line pb-3">
            <p className="flex-1 text-sm"><span className="font-medium">Use a team</span><span className="block text-[13px] leading-snug text-soft">One model plans, one codes, one checks. Takes longer and uses more of your limits.</span></p>
            <Switch label="Use a team" on={on} onChange={onChange} />
          </div>
          <TeamRoles />
        </div>
      )}
    </Popover>
  );
}
