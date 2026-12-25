import { CaretDown } from "@phosphor-icons/react";
import { modelsOf } from "../lib/catalog";
import { useStore } from "../lib/store";
import type { Agent } from "../lib/types";
import { ModelList } from "./ModelList";
import { Button, Popover } from "./ui";

/** The model a provider uses when none is picked. */
export function DefaultModel({ agent, onPick }: { agent: Agent; onPick: (model: string | undefined) => void }) {
  const catalogs = useStore((s) => s.catalogs);
  // Without its own choice, so the list can say what it would be otherwise.
  const plain = { ...agent, defaultModel: undefined };
  const models = modelsOf(plain, catalogs);
  const name = agent.defaultModel ? (models.find((m) => m.id === agent.defaultModel)?.name ?? agent.defaultModel) : `Automatic${models[0]?.hint ? `, ${models[0].hint}` : ""}`;
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">Default model</p>
      <div className="flex rounded-lg bg-ground ring-1 ring-line ring-inset [&>div]:w-full">
        <Popover label="Default model" up={false} width={340} wide trigger={<><span className="min-w-0 flex-1 truncate text-left text-ink">{name}</span><CaretDown size={11} className="shrink-0" /></>}>
          {(close) => <ModelList agent={plain} value={agent.defaultModel ?? ""} automatic onPick={(m) => (onPick(m || undefined), close())} />}
        </Popover>
      </div>
    </div>
  );
}

/** Shown once a new provider works. Its models aren't known any earlier. */
export function ProviderAdded({ agent, onPick, onDone }: { agent: Agent; onPick: (model: string | undefined) => void; onDone: () => void }) {
  return (
    <div className="my-3 space-y-5 rounded-2xl bg-raised p-6 shadow-lift ring-1 ring-line">
      <div>
        <h2 className="font-semibold">{agent.name} is ready</h2>
        <p className="mt-1 text-sm text-soft">Pick the model it uses unless you choose another in a chat. You can change this later under Edit.</p>
      </div>
      <DefaultModel agent={agent} onPick={onPick} />
      <Button solid onClick={onDone}>Done</Button>
    </div>
  );
}
