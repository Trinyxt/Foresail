import { CaretDown, Plus } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { commandsFor, refreshCommands, type Launch } from "../lib/commands";
import { greeting } from "../lib/greeting";
import { projectFor } from "../lib/issues";
import { startThreads } from "../lib/runner";
import { AUTO } from "../lib/auto";
import { modelsOf, problemWith, readyAt } from "../lib/catalog";
import { canTeam, ROLES, roleAgent } from "../lib/team";
import { addProject, go, setDraft, useStore, usePick } from "../lib/store";
import type { Attachment } from "../lib/types";
import { Mooring } from "./Boat";
import BlurText from "./bits/BlurText";
import { EffortPicker } from "./EffortPicker";
import { ModelList } from "./ModelList";
import { checkHost, nameOf } from "../lib/hosts";
import { placeOf } from "../lib/places";
import { membersOf } from "../lib/spaces";
import { ProfilePicker, profilePages } from "./Profiles";
import { canBoss } from "../lib/talk";
import { TeamPicker } from "./TeamPicker";
import { Popover } from "./ui";
import { RunsOn, runsOnPage } from "./RunsOn";
import { Composer, ModePicker, ProjectPicker } from "./Composer";

const DROP = 104;
/** The most room one agent gets, so a few of them stay together. */
const COLUMN = 150;

/** Wires from the message box down to each chosen agent. */
function Fan({ width, columns, picked }: { width: number; columns: number; picked: { id: string; color: string; column: number }[] }) {
  const mid = (picked.length - 1) / 2;
  const row = Math.min(width, columns * COLUMN);
  return (
    <svg aria-hidden width={width} height={DROP} className="block overflow-visible">
      <AnimatePresence>
        {picked.map((p, k) => {
          const to = (width - row) / 2 + ((p.column + 0.5) * row) / columns;
          const port = width / 2 + (k - mid) * 9;
          // An agent almost straight below gets a straight wire instead of a tiny kink.
          const from = Math.abs(to - port) < 16 ? to : port;
          // Outer wires turn first, so they never cross the inner ones.
          const turn = 34 + (mid - Math.abs(k - mid)) * 11;
          const side = Math.sign(to - from);
          const r = Math.min(14, Math.abs(to - from) / 2);
          const d = `M${from} 0 V${turn - r} Q${from} ${turn} ${from + side * r} ${turn} H${to - side * r} Q${to} ${turn} ${to} ${turn + r} V${DROP}`;
          return (
            <motion.path key={p.id} className="wire" stroke={p.color} initial={{ pathLength: 0, opacity: 1, d }} animate={{ pathLength: 1, d }} exit={{ pathLength: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 210, damping: 28 }} />
          );
        })}
      </AnimatePresence>
    </svg>
  );
}

export function Home() {
  const { agents, found, draft, projects, catalogs, settings, keys } = usePick("agents", "found", "draft", "projects", "catalogs", "settings", "keys");
  const [title] = useState(greeting);
  const into = useStore((s) => { const { view } = s; return view.page === "home" && view.folder ? s.folders.find((f) => f.id === view.folder)?.name : undefined; });
  const [error, setError] = useState("");
  const [width, setWidth] = useState(0);
  const column = useRef<HTMLDivElement>(null);
  const project = projects.find((p) => p.id === draft.projectId);
  const place = placeOf(project?.path ?? "");
  const ready = readyAt({ found, keys }, project?.path);
  const usable = (id: string) => !problemWith(agents.find((a) => a.id === id), ready);
  // Ones that aren't installed are on the Agents page, and turn up here once they are.
  const shown = agents.filter((a) => found[a.command] !== null);
  const jobs = (id: string) => (draft.team ? ROLES.filter((r) => roleAgent(settings.team, r.id, agents)?.id === id).map((r) => r.name) : []);
  const picked = shown.map((a, i) => ({ id: a.id, color: a.color, column: i })).filter((a) => (draft.team ? jobs(a.id).length > 0 : draft.agentIds.includes(a.id)) && usable(a.id));
  // Commands belong to an agent, so with several chosen the first one that has any sets the list.
  const chosen = picked.flatMap((p) => agents.find((a) => a.id === p.id) ?? []);
  const speaker = (draft.team ? roleAgent(settings.team, "plan", agents) : chosen.find((a) => a.driver === "claude")) ?? chosen[0];

  useEffect(() => {
    setError("");
    if (!place) return;
    let here = true;
    checkHost(place.host).catch((e) => here && setError(e instanceof Error ? e.message : String(e)));
    return () => void (here = false);
  }, [place?.host]);
  // It answered after all, once the person signed in.
  const answers = useStore((s) => !!place && !!s.hosts[place.host]);
  useEffect(() => void (answers && setError("")), [answers]);

  useLayoutEffect(() => {
    const el = column.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  /** Back to the folder used last on that computer, or on to choosing one. */
  const runOn = (host?: string) => {
    if (host === place?.host) return;
    const last = projects.find((p) => placeOf(p.path)?.host === host);
    if (last || !host) setDraft({ projectId: last?.id ?? null });
    else useStore.setState({ placing: { host } });
  };
  const pick = (id: string) => {
    if (draft.team) return setDraft({ team: false, agentIds: [id], profileId: undefined });
    const now = picked.map((p) => p.id);
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    if (next.length) setDraft({ agentIds: next, profileId: undefined });
  };

  const setTeam = (team: boolean) => setDraft({ team, profileId: undefined, ...(team && { boss: false }) });

  const launch: Launch = async (start) => {
    setError("");
    try {
      const now = useStore.getState();
      if (now.draft.projectId !== "" && !now.projects.some((p) => p.id === now.draft.projectId) && !(await addProject())) throw new Error("Choose a folder first, or pick No folder.");
      if (!picked.length) throw new Error(shown.length ? "Pick an agent first." : "None of your agents are installed yet. Click Add to set one up.");
      if (!draft.team) setDraft({ agentIds: picked.map((p) => p.id) });
      await start();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto px-8">
      <div ref={column} className="m-auto w-full max-w-[720px] pt-4 pb-16">
        <Mooring />
        <h1 aria-label={title} className="mb-9 text-center text-[clamp(2.4rem,5.4vw,3.75rem)] leading-none font-light tracking-[-0.045em]">
          <BlurText text={title} className="justify-center" delay={70} distance={14} blur={8} stepDuration={0.28} />
        </h1>
        <Composer id="new"
          large
          placeholder={into ? `New chat in ${into}` : project ? `Describe a task for ${project.name}` : "Describe a task"}
          folder={project?.path ?? ""}
          others={membersOf(project, projects).slice(1).map((p) => p.path)}
          commands={() => commandsFor(speaker, project?.path ?? "", launch)}
          onCommands={() => refreshCommands(speaker, project?.path ?? "")}
          onRepo={(repo) => void projectFor(repo, draft.projectId).then((projectId) => projectId && setDraft({ projectId }))}
          onSend={(text: string, files: Attachment[]) => launch(() => startThreads(text, files))}
          controls={
            <>
              <ProjectPicker value={draft.projectId} onPick={(projectId) => setDraft({ projectId })} onAdd={addProject} />
              <ModePicker up={false} value={draft.mode} agents={chosen} onPick={(mode) => setDraft({ mode })} />
              <RunsOn host={place?.host} up={false} onPick={runOn} />
              <ProfilePicker folder={project?.path} />
              {draft.team && speaker && canTeam(speaker) && <TeamPicker up={false} on onChange={setTeam} />}
            </>
          }
          ways={[
            { id: "plan", on: draft.plan, set: (plan) => setDraft({ plan }) },
            ...(speaker && canTeam(speaker) ? [{ id: "team" as const, on: draft.team, set: setTeam }] : []),
            ...(!draft.team && picked.length === 1 && canBoss(speaker) ? [{ id: "boss" as const, on: !!draft.boss, set: (boss: boolean) => setDraft({ boss }) }] : []),
            // Several agents always get one each, which it says below.
            ...(draft.projectId !== "" && (draft.team || picked.length < 2) ? [{ id: "copy" as const, on: draft.worktree, set: (worktree: boolean) => setDraft({ worktree }) }] : []),
          ]}
          pages={[runsOnPage({ host: place?.host, onPick: runOn }), ...profilePages(settings.profiles, draft.profileId, project?.path)]}
        />
        {width > 0 && <Fan width={width} columns={shown.length + 1} picked={picked} />}
        <div role="group" aria-label="Agents" className="mx-auto grid" style={{ maxWidth: (shown.length + 1) * COLUMN, gridTemplateColumns: `repeat(${shown.length + 1}, minmax(0, 1fr))` }}>
          {shown.map((a, i) => {
            const on = picked.some((p) => p.id === a.id);
            const missing = problemWith(a, ready);
            return (
              <div key={a.id} className="flex min-w-0 flex-col items-center">
              <button type="button" aria-pressed={on} onClick={() => (!missing ? pick(a.id) : place ? undefined : go({ page: "agents" }))} className="group flex max-w-full flex-col items-center rounded-lg pb-1">
                <Connector color={a.color} on={on} />
                <span className={`mt-3 max-w-full truncate px-1 text-sm transition-colors ${on ? "font-semibold" : "font-medium text-soft group-hover:text-ink"}`}>{a.name}</span>
                {missing && <span className="text-[13px] text-soft">{missing}</span>}
              </button>
              {on && draft.team && <span className="text-center text-sm text-soft">{jobs(a.id).map((j, n) => (n ? j.toLowerCase() : j)).join(", ")}</span>}
              {on && !draft.team && (
                <Popover
                  label={`Model for ${a.name}`}
                  width={290}
                  align={i > shown.length / 2 ? "right" : "left"}
                  trigger={<><span className="truncate" title={modelsOf(a, catalogs).find((m) => m.id === draft.models[a.id])?.name}>{modelsOf(a, catalogs).find((m) => m.id === (draft.models[a.id] ?? ""))?.name ?? (draft.models[a.id] === AUTO ? "Automatic" : draft.models[a.id])}</span><CaretDown size={11} className="shrink-0" /></>}
                >
                  {(close) => <ModelList agent={a} value={draft.models[a.id] ?? ""} onPick={(m) => (setDraft({ models: { ...draft.models, [a.id]: m } }), close())} />}
                </Popover>
              )}
              {on && !draft.team && <EffortPicker agent={a} model={draft.models[a.id] ?? ""} value={draft.efforts[a.id]} align={i > shown.length / 2 ? "right" : "left"} onPick={(e) => setDraft({ efforts: { ...draft.efforts, [a.id]: e } })} />}
              </div>
            );
          })}
          <button type="button" onClick={() => go({ page: "agents" })} className="group flex flex-col items-center rounded-lg pb-2 text-soft hover:text-ink">
            <span className="grid h-[46px] w-9 place-items-center rounded-lg border-2 border-dashed border-line transition-colors group-hover:border-soft"><Plus size={16} weight="bold" /></span>
            <span className="mt-3 text-sm font-medium">Add</span>
          </button>
        </div>
        <p role="status" className="mt-6 min-h-6 text-center text-sm">
          {error ? <><span className="text-cut">{error}</span>{place && !answers && <button type="button" className="ml-2 rounded-md px-2 py-1 font-medium hover:bg-ink/8" onClick={() => useStore.setState({ placing: { host: place.host } })}>Connect to {nameOf(place.host)}</button>}</> : !draft.team && picked.length > 1 && <span className="text-soft">{draft.projectId === "" ? "Each agent works on its own, so you can compare what they do." : "Each agent works in its own copy, so you can compare what they do."}</span>}
        </p>
      </div>
    </div>
  );
}

function Connector({ color, on }: { color: string; on: boolean }) {
  return (
    <motion.svg aria-hidden width={36} height={46} viewBox="0 0 36 46" initial={false} animate={{ y: on ? 0 : 7 }} transition={{ type: "spring", stiffness: 500, damping: 22 }}>
      <rect x={12} y={0} width={12} height={14} rx={3} className="transition-colors duration-200" fill={on ? color : "var(--line)"} />
      <rect x={1} y={9} width={34} height={36} rx={7} className="transition-colors duration-200" fill={on ? "var(--ink)" : "var(--raised)"} stroke={on ? "var(--ink)" : "var(--line)"} strokeWidth={2} />
      {[0, 1, 2].flatMap((c) => [0, 1].map((r) => <rect key={`${c}${r}`} x={8 + c * 8} y={20 + r * 9} width={4} height={5} rx={1} className="transition-colors duration-200" fill={on ? color : "var(--line)"} />))}
    </motion.svg>
  );
}
