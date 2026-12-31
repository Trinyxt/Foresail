import { othersOf, partsOf } from "../lib/spaces";
import { winOf } from "../lib/frames";
import { useOwn } from "./OwnWindows";
import { ArrowClockwise, ArrowCounterClockwise, ArrowDown, CaretRight, ChatsCircle, PencilSimple, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { answerAsk, readQuestions, stopHelper } from "../lib/adapters";
import { commandsFor, refreshCommands } from "../lib/commands";
import { allowMore, canContinue, canSendNow, carryOnNow, continueTurn, decidePlan, editMessage, isNote, nudgeNow, runOf, send, sendNow, sendQueued, sendTyped, skipChecks, stayCapped, stayStopped, stop, stopReview, stopShell, usedTogether, wayNow } from "../lib/runner";
import { doing, lastAsk, type Helper } from "../lib/helpers";
import { isStale } from "../lib/limits";
import { removeNote } from "../lib/notes";
import { busyWith } from "../lib/doing";
import { go, patchThread, showSubagents, threadById, useHead, useHeads, useStore } from "../lib/store";
import { canTeam, ROLES, roleAgent } from "../lib/team";
import { mark } from "../lib/search";
import { useProfileIn } from "../lib/profiles";
import { canUndo } from "../lib/undo";
import { count, isLong, totalOf } from "../lib/usage";
import { openLink } from "../lib/native";
import { shrink } from "../lib/workflows";
import { checkHost } from "../lib/hosts";
import { placeOf } from "../lib/places";
import { AUTO, chosen } from "../lib/auto";
import { imageUrl } from "../lib/files";
import { fixPr, hidePr, lookAtPr, names } from "../lib/github";
import type { Agent, Attachment, Head, Item, Sender } from "../lib/types";
import GradualBlur from "./bits/GradualBlur";
import { FileChip } from "./FileChip";
import { Prose, Typed } from "./Prose";
import { chatRuns, RunsOn, runsOnPage } from "./RunsOn";
import { canBoss, stopAll } from "../lib/talk";
import { canReview, secondOpinion, sendReview, whoToAsk } from "../lib/second";
import { Asking } from "./Asking";
import { ContextRing } from "./Usage";
import { chatWidth, WidthHandles } from "./WidthHandles";
import { TeamPicker } from "./TeamPicker";
import { TerminalDrawer } from "./TerminalDrawer";
import { EffortPicker } from "./EffortPicker";
import { AgentPicker, Composer, ModePicker } from "./Composer";
import { atWhen, Button, CopyButton, duration, IconButton, sends, WorkingText } from "./ui";

export function ThreadView({ id, active, split }: { id: string; split: boolean; /** The one in use, when several are open. */ active: boolean }) {
  const thread = useHead(id);
  const agents = useStore((s) => s.agents);
  const settings = useStore((s) => s.settings);
  const terminal = useStore((s) => !!s.terminals[id]);
  const own = useOwn();
  const [away, setAway] = useState(false);
  const agent = agents.find((a) => a.id === thread?.agentId);
  const team = !!agent && canTeam(agent) && !!thread?.team;
  const busy = thread?.status === "working" || thread?.status === "waiting";

  const stopped = useStore((s) => { const t = s.threads.find((t) => t.id === id); return !!t && canContinue(t); });

  const question = useStore((s) => s.threads.find((t) => t.id === id)?.items.find((i) => i.kind === "question" && i.state === "open"));
  const foot = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  // Back to the message box once the last one is answered.
  useEffect(() => {
    const { activeElement, body } = winOf(foot.current).document;
    if (asked.current && !question && active && (!activeElement || activeElement === body)) foot.current?.querySelector<HTMLElement>("[data-composer] textarea")?.focus();
    asked.current = !!question;
  }, [question, active]);

  const host = placeOf(thread?.cwd ?? "")?.host;
  // Opens the connection before it's needed, and finds out where home is.
  useEffect(() => {
    if (active && host && !useStore.getState().hosts[host]) checkHost(host).catch(() => {});
  }, [active, host]);

  const setTeam = (team: boolean) => patchThread(id, () => ({ team, ...(team && { boss: undefined }) }));

  if (!thread) return <p className="m-auto text-soft">This chat has been deleted.</p>;
  return (
    <div className="flex min-h-0 flex-1" style={chatWidth(settings.chatWidth)}>
      <div className="flex min-w-0 flex-1 flex-col">
      <section className="relative flex min-h-0 flex-1 flex-col px-6">
        {!split && <WidthHandles />}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {own && <div aria-hidden className="pointer-events-none absolute inset-0 z-10"><div className="mx-auto h-full max-w-(--chat)"><span className="block h-full w-[3px] rounded-t-full" style={{ marginLeft: 18.5, background: agent?.color ?? "var(--line)" }} /></div></div>}
          <Conversation thread={thread} color={agent?.color ?? "var(--line)"} away={away} setAway={setAway} />
          <GradualBlur position="bottom" height="3.5rem" strength={1} layers={5} zIndex={5} />
          <AnimatePresence>
            {away && (
              <motion.button type="button" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} onClick={() => setAway(false)} className="absolute bottom-3 left-1/2 z-20 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-medium text-on-accent">
                <ArrowDown size={14} weight="bold" /> Latest
              </motion.button>
            )}
          </AnimatePresence>
        </div>
        <div ref={foot} className="relative mx-auto w-full max-w-(--chat) pb-5">
          {thread.capped && !busy ? <Capped thread={thread} capped={thread.capped} /> : thread.limited ? <Limited thread={thread} limited={thread.limited} team={team} /> : agent && !busy && <LongChat thread={thread} agent={agent} />}
          {thread.boss && <Crew boss={thread} />}
          {thread.pr && <PullLine thread={thread} pr={thread.pr} agent={agent} busy={busy} />}
          {question?.kind === "question" && <Asking key={question.id} item={question} threadId={id} active={active} onStop={() => stop(id)} />}
          {/* It keeps what was typed and attached, out of sight. */}
          <div inert={!!question} className={question ? "absolute inset-x-0 bottom-0 -z-10 opacity-0" : undefined}>
          <Composer
            id={id}
            autoFocus={active}
            placeholder={busy ? (split ? (settings.sendNow === "all" ? "Send now" : "Send next") : settings.sendNow === "all" ? "Add a message to send now" : "Add a message to send next") : `Reply to ${agent?.name ?? "the agent"}${split ? "" : ", or type / for commands"}`}
            folder={thread.cwd}
            others={othersOf(thread).map((p) => p.path)}
            commands={() => commandsFor(agent, thread.cwd, threadById(id)!)}
            onCommands={() => refreshCommands(agent, thread.cwd)}
            onSend={(text, files) => (setAway(false), sendTyped(id, text, files))}
            onStop={busy ? () => stop(id) : undefined}
            onContinue={stopped ? () => (setAway(false), continueTurn(id)) : undefined}
            gauge={!team && <ContextRing thread={thread} />}
            controls={
              <>
                {!team && <AgentPicker auto={thread.auto} agentId={thread.agentId} model={thread.model} folder={thread.cwd} profileId={thread.profileId} onProfile={(p) => (p ? useProfileIn(id, p) : patchThread(id, () => ({ profileId: undefined })))} onPick={(agentId, model) => patchThread(id, () => ({ agentId, ...chosen(model) }))} />}
                {!team && <EffortPicker agent={agent} model={thread.auto && !thread.model ? AUTO : thread.model} value={thread.effort} onPick={(effort) => patchThread(id, () => ({ effort }))} />}
                {team && <TeamPicker on onChange={setTeam} />}
                <ModePicker value={thread.mode} agents={team ? ROLES.flatMap((r) => roleAgent(settings.team, r.id, agents) ?? []) : agent ? [agent] : []} onPick={(mode) => patchThread(id, () => ({ mode }))} />
                <RunsOn {...chatRuns(thread, busy)} />
              </>
            }
            ways={[
              { id: "plan", on: thread.plan, set: (plan) => patchThread(id, () => ({ plan })) },
              ...(agent && canTeam(agent) ? [{ id: "team" as const, on: team, set: setTeam }] : []),
              ...(!team && !thread.parentId && canBoss(agent) ? [{ id: "boss" as const, on: !!thread.boss, set: (boss: boolean) => patchThread(id, () => ({ boss: boss || undefined })) }] : []),
            ]}
            pages={[runsOnPage(chatRuns(thread, busy))]}
          />
          </div>
        </div>
      </section>
      <AnimatePresence initial={false}>{terminal && <TerminalDrawer key="terminal" thread={thread} />}</AnimatePresence>
      </div>
    </div>
  );
}

/** A usage limit cut this chat short, and it carries on once that resets. */
function Limited({ thread, limited, team }: { thread: Head; limited: NonNullable<Head["limited"]>; team: boolean }) {
  const name = useStore((s) => s.agents.find((a) => a.id === limited.agentId)?.name ?? "The agent");
  return (
    <div role="status" className="relative z-10 mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 pr-1.5 pl-13 text-sm">
      <p className="min-w-56 flex-1 leading-snug">{isStale(limited) ? `${name}'s usage limit has reset, so this chat can carry on.` : <>{name} reached its usage limit. This chat carries on by itself <span className="font-medium whitespace-nowrap">{atWhen(limited.until)}</span>.</>}</p>
      <div className="-ml-2 flex items-center gap-2">
        {!team && <AgentPicker trigger="Use another agent" auto={thread.auto} agentId={thread.agentId} model={thread.model} onPick={(agentId, model) => (patchThread(thread.id, () => ({ agentId, ...chosen(model) })), carryOnNow(thread.id))} />}
        <Button onClick={() => carryOnNow(thread.id)}>Carry on now</Button>
        <IconButton label="Don't carry on" onClick={() => stayStopped(thread.id)}><X size={15} /></IconButton>
      </div>
    </div>
  );
}

/** This chat, or its goal, used as many tokens as it may. */
function Capped({ thread, capped }: { thread: Head; capped: NonNullable<Head["capped"]> }) {
  const { goal, used, most, begun } = capped;
  // As much again, going by what was set and not by what came after.
  const [more] = useState(most);
  return (
    <div role="status" className="relative z-10 mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 pr-1.5 pl-13 text-sm">
      <p className="min-w-56 flex-1 leading-snug">{capped.boss ? "The boss and its chats have" : goal ? "The goal has" : "This chat has"} used {count(used)} tokens, and {capped.boss ? "their" : "its"} limit is {count(most)}.{begun ? "" : goal ? " It still has more to do." : " Your message is waiting."}</p>
      <div className="flex items-center gap-2">
        <Button onClick={() => allowMore(thread.id, more)}>Allow {count(more)} more</Button>
        <Button onClick={() => allowMore(thread.id)}>No limit</Button>
        <IconButton label="Leave it stopped" onClick={() => stayCapped(thread.id)}><X size={15} /></IconButton>
      </div>
    </div>
  );
}

/** Offers to shrink a chat that has become expensive to carry on. */
function LongChat({ thread, agent }: { thread: Head; agent: Agent }) {
  const filled = thread.filled?.[agent.id];
  const own = useStore((s) => s.settings.compactAt);
  // It does this by itself at a size someone chose.
  if (own && (agent.driver === "claude" || agent.driver === "codex")) return null;
  if (!filled || !isLong(filled) || filled.size < (thread.longIsFine ?? 0) * 1.5) return null;
  return (
    <div role="status" className="relative z-10 mb-2 flex items-center gap-2 pr-1.5 pl-13 text-sm">
      <p className="min-w-0 flex-1 leading-snug">This chat is long. {agent.name} reads {count(filled.size)} tokens again for every step.</p>
      <Button onClick={() => shrink(thread.id)}>Shrink it</Button>
      <IconButton label="Not now" onClick={() => patchThread(thread.id, () => ({ longIsFine: filled.size }))}><X size={15} /></IconButton>
    </div>
  );
}

/** How the chats that work for this one are doing. */
function Crew({ boss }: { boss: Head }) {
  const all = useHeads();
  const kids = all.filter((t) => t.parentId === boss.id);
  if (!kids.length) return null;
  const needs = kids.find((t) => t.status === "waiting" || t.status === "failed");
  const [working, waiting, failed] = ["working", "waiting", "failed"].map((s) => kids.filter((t) => t.status === s).length);
  // The boss itself says so when it's the one that stopped.
  const held = !boss.capped && kids.find((t) => t.capped?.boss);
  const done = kids.length - working - waiting - failed - kids.filter((t) => t.capped).length;
  const said = [working && `${working} working`, waiting && `${waiting} ${waiting === 1 ? "needs" : "need"} you`, failed && `${failed} failed`, done && `${done} done`].filter(Boolean).join(", ");
  const most = boss.bossCap ?? useStore.getState().settings.bossTokens;
  return (
    <>
      {held && <Capped thread={held} capped={held.capped!} />}
      <div role="status" className="relative z-10 mb-2 flex min-h-9 items-center gap-2 pr-1.5 pl-13 text-sm">
        <p className="min-w-0 flex-1 leading-snug">{kids.length === 1 ? "1 chat" : `${kids.length} chats`} for this boss: {said || "stopped"}. {boss.held?.length ? "It reads what's done once the rest is in. " : ""}<span className="whitespace-nowrap text-soft tabular-nums">{count(usedTogether(boss.id))}{most ? ` of ${count(most)}` : ""} tokens</span></p>
        {needs && <Button onClick={() => go({ page: "thread", id: needs.id })}>{needs.status === "failed" ? "See what failed" : "Answer it"}</Button>}
        {working + waiting > 0 && <Button onClick={() => stopAll(boss.id)}>Stop all</Button>}
      </div>
    </>
  );
}

/** How GitHub's checks on this chat's pull request are doing. */
function PullLine({ thread, pr, agent, busy }: { thread: Head; pr: NonNullable<Head["pr"]>; agent: Agent | undefined; busy: boolean }) {
  const [looking, setLooking] = useState(false);
  if (pr.state === "closed" || pr.state === "none" || pr.hidden === pr.state) return null;
  const fixing = busy && pr.told === pr.sha;
  const said = pr.state === "running" ? "GitHub is running its checks." : pr.state === "passed" ? "GitHub's checks passed." : fixing ? `${agent?.name ?? "The agent"} is looking at what GitHub's checks found.` : `GitHub's checks failed: ${names(pr.failed)}.`;
  return (
    <div role="status" className="relative z-10 mb-2 flex min-h-9 items-center gap-2 pr-1.5 pl-13 text-sm">
      <p className="min-w-0 flex-1 leading-snug"><a href={pr.url} onClick={(e) => (e.preventDefault(), openLink(pr.url))} className="font-medium underline decoration-ink/30 underline-offset-2 hover:decoration-ink">Pull request #{pr.number}</a>. {said}</p>
      {pr.state === "failed" && !fixing && agent && <Button onClick={() => fixPr(thread.id)}>Fix them</Button>}
      {!fixing && <IconButton label="Check again" disabled={looking} onClick={() => (setLooking(true), lookAtPr(thread.id).catch(() => {}).finally(() => setLooking(false)))}><ArrowClockwise size={15} className={looking ? "animate-spin motion-reduce:animate-none" : ""} /></IconButton>}
      <IconButton label="Hide this" onClick={() => hidePr(thread.id)}><X size={15} /></IconButton>
    </div>
  );
}

/** How many entries are drawn to begin with. Earlier ones join as you scroll up to them. */
const FIRST = 50;

function Conversation({ thread, color, away, setAway }: { thread: Head; color: string; away: boolean; setAway: (away: boolean) => void }) {
  const { id } = thread;
  const items = useStore((s) => s.threads.find((t) => t.id === id)?.items);
  // Side questions have a chat of their own.
  const all = useMemo(() => (items ?? []).filter((i) => i.kind !== "aside"), [items]);
  const agents = useStore((s) => s.agents);
  const agent = agents.find((a) => a.id === thread.agentId);
  // With a team, the wire takes on the colour of whoever is at work.
  const wires = useMemo(() => {
    let now = color;
    return all.map((i) => (now = i.kind === "user" && !i.steer ? color : i.kind === "step" ? (agents.find((a) => a.id === i.agentId)?.color ?? now) : now));
  }, [all, agents, color]);
  const scroller = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState(() => Math.max(0, all.length - FIRST));
  // Going back to an earlier message leaves fewer than there were.
  const start = Math.min(from, Math.max(0, all.length - FIRST));
  /** How far the view was from the end before earlier entries joined, so it can stay put. */
  const hold = useRef<number | null>(null);
  const more = () => {
    const el = scroller.current;
    if (!el || !start || hold.current !== null) return;
    hold.current = el.scrollHeight - el.scrollTop;
    setFrom(Math.max(0, start - Math.max(FIRST, all.length - start)));
  };

  // Follow new output, unless the reader has scrolled up.
  useLayoutEffect(() => {
    if (!away) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [all, thread.queue, away]);
  useLayoutEffect(() => {
    const el = scroller.current!;
    if (hold.current !== null) el.scrollTop = el.scrollHeight - hold.current;
    hold.current = null;
    if (el.scrollHeight < el.clientHeight * 2) more();
  }, [start]);
  // Goes to a message that was searched for.
  const jump = useStore((s) => (s.jump?.threadId === id ? s.jump : null));
  useLayoutEffect(() => {
    if (!jump) return;
    const at = all.findIndex((i) => i.id === jump.itemId);
    if (at >= 0) {
      setAway(true);
      // The ones before it are there too, so it isn't stuck to the top.
      if (at < start) return setFrom(Math.max(0, at - 4));
      const el = scroller.current!;
      const entry = el.firstElementChild!.children[at - start];
      const place = (mark(entry, jump.phrase) ?? entry).getBoundingClientRect();
      el.scrollTop += place.top - el.getBoundingClientRect().top - el.clientHeight / 3;
    }
    useStore.setState({ jump: null });
  }, [jump, start]);
  // Lets go of the earlier ones again after a long stretch at the end.
  useEffect(() => {
    if (!away && all.length - start > FIRST * 4) setFrom(all.length - FIRST);
  }, [all.length, away]);
  // The search in the page only finds what's there.
  useEffect(() => {
    const find = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && setAway(true) === undefined && setFrom(0);
    const w = winOf(scroller.current);
    w.addEventListener("keydown", find);
    return () => w.removeEventListener("keydown", find);
  }, []);

  return (
    <div
      ref={scroller}
      data-scroller
      onScroll={(e) => {
        const el = e.currentTarget;
        setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 80);
        if (el.scrollTop < 1500) more();
      }}
      className="-mx-6 min-h-0 flex-1 overflow-y-auto px-[calc(24px-var(--bar))] [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
    >
      <div data-wire={wires[start]} className="mx-auto max-w-(--chat) space-y-3 pt-10 pr-2 pb-20 pl-[52px]">
        {all.slice(start).map((item, i, shown) => {
          const last = i === shown.length - 1;
          return <WireColor key={item.id} value={wires[start + i] ?? color}><Entry item={item} threadId={id} last={last} failed={last && thread.status === "failed"} /></WireColor>;
        })}
        {thread.status === "working" && <Working thread={thread} items={all} />}
        {thread.queue.map((q, i) => isNote(q) ? (
          <div key={i} className="flex items-center gap-2">
            <div className="min-w-0 flex-1"><Note from={q.from} text={q.display ?? q.text} /></div>
            {thread.status === "working" || thread.status === "waiting" ? <span className="shrink-0 text-[13px] text-soft">Waiting for {agent?.name ?? "the agent"}</span> : i ? null : <button type="button" onClick={() => sendQueued(id)} className="h-6 shrink-0 rounded-md px-2 text-[13px] font-medium hover:bg-ink/8">Send now</button>}
            <button type="button" aria-label="Don't pass this on" title="Don't pass this on" className="grid size-6 shrink-0 place-items-center rounded text-soft hover:bg-ink/8 hover:text-ink" onClick={() => patchThread(id, (t) => ({ queue: t.queue.filter((_, k) => k !== i) }))}><X size={14} /></button>
          </div>
        ) : (
          <div key={i} className="ml-auto flex w-fit max-w-[min(85%,44rem)] items-start gap-3 rounded-xl px-4 py-2.5 text-soft ring-1 ring-line">
            <div className="prose-agent max-h-36 min-w-0 flex-1 overflow-hidden break-words"><Typed text={q.display || q.text || q.files?.map((f) => f.name).join(", ") || ""} /></div>
            {thread.status === "working" || thread.status === "waiting" ? <span className="flex items-center gap-2 text-[13px] leading-6">{canSendNow(id, q) && <button type="button" title={{ say: `${agent?.name} reads it before its next step`, skill: `${agent?.name} runs it before its next step`, stop: `Stops ${agent?.name ?? "the agent"} and has it carry on with this in mind`, turn: `Stops ${agent?.name ?? "the agent"}, runs this, and has it carry on` }[wayNow(id, q)!]} onClick={() => sendNow(id, q)} className="h-6 rounded-md px-2 font-medium text-ink hover:bg-ink/8">Send now</button>}Sends next</span> : i ? null : <button type="button" onClick={() => sendQueued(id)} className="h-6 rounded-md px-2 text-[13px] font-medium text-ink hover:bg-ink/8">Send now</button>}
            <button type="button" aria-label="Remove from queue" className="grid size-6 place-items-center rounded hover:bg-ink/8 hover:text-ink" onClick={() => patchThread(id, (t) => ({ queue: t.queue.filter((_, k) => k !== i) }))}><X size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

const minutes = (ms: number) => { const m = Math.floor(ms / 60_000); return m >= 60 && m % 60 === 0 ? (m === 60 ? "1 hour" : `${m / 60} hours`) : `${m} minutes`; };

function Working({ thread, items }: { thread: Head; items: Item[] }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const now = Date.now();
  const time = (ms: number) => duration(Math.max(0, Math.round(ms / 1000)));
  const { what, since, quiet, stopsAt, trouble } = busyWith({ id: thread.id, items }, now);
  const all = now - (thread.startedAt ?? now);
  // Not said twice when the whole turn is this one step.
  const both = !!since && now - since >= 10_000 && all - (now - since) >= 10_000;
  return (
    <div className="pt-1 text-sm text-soft tabular-nums">
      <p className="flex flex-wrap gap-x-2">
        <span role="status"><WorkingText>{what}</WorkingText></span>
        <span>{both ? `${time(now - since)}, ${time(all)} in total` : time(all)}</span>
      </p>
      {trouble && (
        <p className="mt-0.5 text-[13px] leading-snug">
          {trouble.why}.{trouble.next && (trouble.next - now > 1000 ? ` Trying again in ${time(trouble.next - now)}.` : " Trying again now.")}
          {trouble.said && <span className="block max-w-prose wrap-anywhere">It said: {trouble.said}</span>}
        </p>
      )}
      {quiet && <p className="mt-0.5 text-[13px]">{`Nothing new for ${minutes(quiet)}.${stopsAt ? ` Foresail stops it at ${minutes(stopsAt)}, which you can change in Settings.` : ""}`}</p>}
    </div>
  );
}

const WireColor = createContext("var(--line)");
/** In the subagents panel, which has no wire. */
export const Inside = createContext(false);

/** Where an entry clips onto the wire. At a `turn` the wire may change colour. LeadWire looks for those. */
function Clip({ color: own, top, solid, turn }: { color?: string; top: number; solid?: boolean; turn?: boolean }) {
  const wire = useContext(WireColor);
  const color = own ?? wire;
  if (useContext(Inside)) return null;
  return <span aria-hidden data-turn={turn ? wire : undefined} className="clip absolute z-20 size-[11px] rounded-full border-[3px]" style={{ left: -37.5, top, borderColor: color, background: solid ? color : "var(--ground)" }} />;
}

interface Shown<K extends Item["kind"]> { item: Extract<Item, { kind: K }>; threadId: string }

/** Takes no more of the thread than it needs. Otherwise every entry would be drawn again for each new word. */
export const Entry = memo(function Entry({ item, threadId, last, failed }: { item: Item; threadId: string; last: boolean; /** The turn that just ended here went wrong. */ failed: boolean }) {
  switch (item.kind) {
    case "user":
      return <Asked item={item} threadId={threadId} last={last} />;
    case "aside":
      return null;
    case "shell":
      return item.check || item.setup ? <Checks item={item} threadId={threadId} /> : <Shell item={item} threadId={threadId} />;
    case "text":
      return (
        <div className="prose-agent py-1">
          <Prose text={item.text} live={item.live} />
          {item.summary && <p className="mt-3 text-[13px] text-soft">The agent carries on from this summary. You can still read everything above, but it no longer does.</p>}
          {item.noted?.map((n) => (
            <p key={n} className="mt-3 flex items-start gap-3 text-[13px] text-soft">
              <span className="min-w-0 flex-1 select-text"><span className="font-medium text-ink">Noted for later chats:</span> {n}</span>
              <button type="button" onClick={() => removeNote(threadId, item.id, n)} className="-my-0.5 h-6 shrink-0 rounded-md px-2 font-medium text-ink hover:bg-ink/8">Remove</button>
            </p>
          ))}
        </div>
      );
    case "thinking":
      return <Fold title={item.live ? "Thinking" : "Thought it through"} body={item.text} />;
    case "tool":
      return <Tool item={item} />;
    case "helper":
      return <Subagent item={item} threadId={threadId} />;
    case "step":
      return <Step item={item} threadId={threadId} />;
    case "ask":
      return <Ask item={item} threadId={threadId} />;
    case "question":
      return <Questions item={item} />;
    case "stuck":
      return <Stuck item={item} threadId={threadId} />;
    case "error":
      return (
        <div role="alert" className="relative rounded-xl px-4 py-3 ring-1 ring-cut/50">
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-cut select-text">{item.text}</p>
        </div>
      );
    case "undo":
      return <Undone item={item} threadId={threadId} />;
    case "kept":
      return <Kept item={item} threadId={threadId} />;
    case "review":
      return <SecondOpinion item={item} threadId={threadId} />;
    case "end":
      return (
        <div className="flex h-7 items-center gap-1 pb-4 text-[13px] text-soft box-content">
          <p className="mr-1">{item.capped ? "Stopped at its limit after" : item.stopped ? "You stopped this after" : "Took"} {duration(item.seconds)}{item.tokens && `, ${count(totalOf(item.tokens))} tokens`}{item.failing && `. ${item.failing}.`}</p>
          {replyBefore(threadId, item.id) && <CopyButton label="Copy reply" text={() => replyBefore(threadId, item.id)} />}
          {failed && (
            <button type="button" onClick={() => retry(threadId)} className="flex h-7 items-center gap-1.5 rounded-md px-2 font-medium text-ink hover:bg-ink/8"><ArrowClockwise size={14} weight="bold" /> Try again</button>
          )}
          <AskAnother threadId={threadId} endId={item.id} />
        </div>
      );
  }
});

/** What the agent wrote in the turn that ends at `endId`. */
function replyBefore(threadId: string, endId: string) {
  const all = threadById(threadId)?.items ?? [];
  const items = all.slice(0, all.findIndex((i) => i.id === endId));
  const asked = lastAsk(items);
  return items.slice(asked + 1).flatMap((i) => (i.kind === "text" ? [i.text] : [])).join("\n\n");
}

function retry(threadId: string) {
  const last = threadById(threadId)?.items.findLast((i) => i.kind === "user" && !i.steer);
  if (last?.kind === "user") send(threadId, last.sent ?? last.text, last.files, undefined, { display: last.text, goal: last.goal, from: last.from, aside: last.aside });
}

export function Fold({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-sm text-soft">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 rounded hover:text-ink">
        {title} <CaretRight size={12} className={`transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && <div className="prose-agent mt-2"><Typed text={body} /></div>}
    </div>
  );
}

/** A way to the chat an agent started or wrote to. */
function OpenChat({ said = "" }: { said?: string }) {
  const id = /\(chat ([0-9a-f-]{8})\)/.exec(said)?.[1];
  const to = useStore((s) => (id ? s.threads.find((t) => t.id.startsWith(id))?.id : undefined));
  return to ? <button type="button" onClick={() => go({ page: "thread", id: to })} className="mt-1 text-[13px] font-medium text-ink underline decoration-line decoration-2 underline-offset-2 hover:decoration-ink">Open chat</button> : null;
}

/** What an agent saw when it looked at a page. Small, until it's clicked. */
function Seen({ file }: { file: Attachment }) {
  const [url, setUrl] = useState("");
  const [large, setLarge] = useState(false);
  useEffect(() => {
    let here = true;
    imageUrl(file).then((u) => here && setUrl(u), () => {});
    return () => void (here = false);
  }, [file.path]);
  if (!url) return null;
  return (
    <button type="button" aria-expanded={large} aria-label={large ? "Make the picture smaller" : "Make the picture larger"} onClick={() => setLarge(!large)} className="mt-2 block rounded-lg">
      <img src={url} alt="The page as the agent saw it" draggable={false} className={`rounded-lg bg-sunk ring-1 ring-line ${large ? "max-h-[70vh] max-w-full object-contain" : "h-28 w-auto max-w-64 object-cover object-top"}`} />
    </button>
  );
}

function Tool({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const failed = item.state === "failed";
  const running = item.state === "running";
  // One line has no room for all of it.
  const long = item.detail.length > 60 || item.detail.includes("\n");
  const more = !!item.output || long;
  return (
    <div className="relative text-sm">
      <Clip color={failed ? "var(--cut)" : undefined} top={5} solid={running} />
      <button type="button" aria-expanded={open} disabled={!more} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 rounded text-left text-soft enabled:hover:text-ink">
        <span className={`shrink-0 font-medium ${failed ? "text-cut" : running ? "text-ink" : ""}`}>{item.label}{failed && ", failed"}</span>
        <span className="min-w-0 truncate font-mono text-[13px]">{item.detail}</span>
        {more && <CaretRight size={12} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />}
      </button>
      {item.picture && <Seen file={item.picture} />}
      {/^(Start a subchat|Message chat)$/.test(item.label) && <OpenChat said={item.output} />}
      {open && more && (
        <div className="mt-2 max-h-72 divide-y divide-line overflow-auto rounded-lg bg-sunk px-4 font-mono text-[13px] leading-relaxed select-text">
          {long && <pre className="py-3 break-words whitespace-pre-wrap">{item.detail}</pre>}
          {item.output && <pre className="py-3 break-words whitespace-pre-wrap">{item.output}</pre>}
        </div>
      )}
    </div>
  );
}

const ENDED = { done: "", failed: "Failed after ", stopped: "Stopped after " };

/** How long it has been at it, or took. */
export function HelperTime({ helper: h, short }: { helper: Helper; /** How it ended is said already. */ short?: boolean }) {
  return (
    <span className={`shrink-0 text-[13px] tabular-nums ${h.state === "failed" ? "font-medium text-cut" : "text-soft"}`}>
      {h.state === "running" ? <Since at={h.startedAt} /> : h.seconds !== undefined && `${short ? "" : ENDED[h.state]}${duration(h.seconds)}`}
    </span>
  );
}

export function StopHelper({ helper, threadId }: { helper: Helper; threadId: string }) {
  const [error, setError] = useState("");
  if (helper.state !== "running" || !helper.taskId) return null;
  const halt = () => {
    const run = runOf(threadId);
    if (run) stopHelper(run, helper).catch((e) => setError(String(e)));
  };
  return <button type="button" aria-label={`Stop subagent: ${helper.task}`} title={error || undefined} onClick={halt} className="h-7 shrink-0 rounded-md px-2 text-[13px] font-medium text-ink hover:bg-ink/8">{error ? "Couldn't stop" : "Stop"}</button>;
}

/** An agent the agent started. What it does is in the panel on the right, so here it's only a line or two. */
function Subagent({ item, threadId }: Shown<"helper">) {
  const showing = useStore((s) => s.subagents?.threadId === threadId && s.subagents.helper === item.id);
  const inside = useContext(Inside);
  const running = item.state === "running";
  const kind = item.type && item.type !== "general-purpose" ? item.type : "";
  return (
    <div className="relative text-sm" data-subagent={item.state}>
      <Clip color={item.state === "failed" ? "var(--cut)" : undefined} top={9} solid={running} />
      <div className="flex min-h-7 items-center gap-3">
        <button type="button" aria-pressed={showing} title="See what it's doing" onClick={() => showSubagents(threadId, showing ? null : item.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded text-left hover:text-soft">
          <span className="shrink-0 text-soft">{kind ? `Subagent, ${kind}` : "Subagent"}</span>
          <span className={`min-w-0 truncate font-medium ${showing ? "underline underline-offset-4" : ""}`}>{item.task || "Working on part of this"}</span>
          <CaretRight size={12} className="shrink-0 text-soft" />
        </button>
        <HelperTime helper={item} />
        <StopHelper helper={item} threadId={threadId} />
      </div>
      {running && !inside && <p className="truncate text-soft">{doing(item)}</p>}
    </div>
  );
}

function Since({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <>{duration(Math.max(0, Math.round((Date.now() - at) / 1000)))}</>;
}

/** What the agent was told by another chat or the side chat: a line, that opens to show what it says. */
function Note({ from, text, start = false }: { from?: Sender; text: string; start?: boolean }) {
  const [open, setOpen] = useState(start);
  const there = useStore((s) => !!from && s.threads.some((t) => t.id === from.id));
  const what = text.replace(/[*_`#>|]+/g, " ").replace(/\]\([^)]*\)|\[/g, "").replace(/^\s*-\s/, "").replace(/\s+/g, " ").trim();
  return (
    <div className="text-sm text-soft">
      <div className="flex min-h-6 min-w-0 items-center gap-1.5">
        <ChatsCircle size={15} className="shrink-0" />
        <span className="shrink-0">{!from ? "From the side chat" : from.report ? "Reply from" : "From"}</span>
        {from && (there ? <button type="button" onClick={() => go({ page: "thread", id: from.id })} className="max-w-[45%] shrink-0 truncate font-medium text-ink underline decoration-line decoration-2 underline-offset-2 hover:decoration-ink">{from.title}</button> : <span className="max-w-[45%] shrink-0 truncate font-medium">{from.title}</span>)}
        <button type="button" aria-expanded={open} aria-label={open ? "Hide what it says" : "Show what it says"} onClick={() => setOpen(!open)} className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded text-left hover:text-ink">
          {!open && <span className="min-w-0 truncate opacity-75">{what.slice(0, 200)}</span>}
          <CaretRight size={12} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
      </div>
      {open && <div className="prose-agent mt-1.5 pl-[21px] leading-relaxed break-words"><Prose text={text} pictures={false} /></div>}
    </div>
  );
}

/** A message you sent. Editing it goes back to that point in the conversation. */
function Asked({ item, threadId, last }: Shown<"user"> & { last: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  // Yours are on the right. What a subagent was told is on the left, with everything else.
  const mine = !useContext(Inside);
  const undoable = useStore((s) => !!item.saves && canUndo(s.threads.find((t) => t.id === threadId), item.id));
  // What a subchat was asked to do is what it's about, so that starts open.
  const first = useStore((s) => s.threads.find((t) => t.id === threadId)?.items[0]?.id === item.id);
  const undo = () => useStore.setState({ undoing: { threadId, itemId: item.id } });
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 360)}px`;
  }, [draft]);
  useEffect(() => {
    if (editing) input.current?.setSelectionRange(item.text.length, item.text.length);
  }, [editing]);

  const files = item.files && <ul aria-label="Attached files" className={`flex flex-wrap gap-2 ${item.text ? "mt-3" : ""}`}>{item.files.map((f) => <li key={f.path}><FileChip file={f} large /></li>)}</ul>;
  const save = () => {
    const text = draft!.trim();
    if (!text && !item.files) return;
    setDraft(null);
    editMessage(threadId, item.id, text);
  };
  if (editing)
    return (
      <div className="relative my-2 rounded-xl bg-raised p-4 shadow-lift ring-1 ring-line focus-within:ring-ink/40">
        <Clip top={20} solid turn />
        <textarea
          ref={input}
          autoFocus
          aria-label="Edit message"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (sends(e)) save();
            else if (e.key === "Escape") setDraft(null);
            else return;
            e.preventDefault();
          }}
          className="block w-full resize-none bg-transparent leading-relaxed select-text"
        />
        {files}
        <div className="mt-3 flex items-center gap-2">
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-soft">{last ? "" : "Everything below this is replaced. Files already changed stay as they are."}{undoable && <> <button type="button" onClick={undo} className="font-medium text-ink underline underline-offset-2 hover:no-underline">Undo changes first</button></>}</p>
          <Button onClick={() => setDraft(null)}>Cancel</Button>
          <Button solid disabled={!draft.trim() && !item.files} onClick={save}>Send</Button>
        </div>
      </div>
    );
  if (isNote(item))
    return (
      <div className="group relative flex items-start gap-1">
        <Clip top={5} turn={!item.steer} />
        <div className="min-w-0 flex-1"><Note from={item.from} text={item.text} start={first} /></div>
        {undoable && <IconButton label="Undo changes from here" className="size-6! opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" onClick={undo}><ArrowCounterClockwise size={14} /></IconButton>}
      </div>
    );
  return (
    <div className="pt-5 pb-1 first:pt-0">
    <div className={`group relative flex items-end gap-1 ${mine ? "flex-row-reverse" : ""}`}>
      <Clip top={17} solid turn />
      <div className={`max-w-[min(85%,44rem)] min-w-0 rounded-xl px-4 py-2.5 bg-raised`}>
        {item.text && <div className="prose-agent leading-relaxed break-words"><Typed text={item.text} /></div>}
        {files}
      </div>
      <div className="flex shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        {!item.steer && <IconButton label="Edit message" className="size-7!" onClick={() => setDraft(item.text)}><PencilSimple size={15} /></IconButton>}
        {undoable && <IconButton label="Undo changes from here" className="size-7!" onClick={undo}><ArrowCounterClockwise size={15} /></IconButton>}
        <CopyButton label="Copy message" text={() => item.text} />
      </div>
    </div>
    </div>
  );
}

/** It keeps failing in the same way. */
function Stuck({ item, threadId }: Shown<"stuck">) {
  // Only while there's something to stop.
  const able = useStore((s) => !item.told && s.threads.find((t) => t.id === threadId)?.status === "working") && canSendNow(threadId, { text: "" });
  return (
    <div className="relative flex items-start gap-3 text-sm">
      <Clip color="var(--cut)" top={5} />
      <p className="min-w-0 flex-1 leading-relaxed">
        <span className="font-medium">{item.told ? `Failed ${item.times} times in the same way.` : "This may be stuck."}</span>{" "}
        <span className="text-soft">{item.told ? "Foresail told the agent to try something else." : `The same thing has failed ${item.times} times.`}</span>
      </p>
      {able && <button type="button" title="Stops the agent and tells it to try something else" onClick={() => nudgeNow(threadId, item)} className="-my-0.5 h-7 shrink-0 rounded-md px-2 text-[13px] font-medium hover:bg-ink/8">Tell it to change course</button>}
    </div>
  );
}

const some = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

function Kept({ item, threadId }: Shown<"kept">) {
  const [open, setOpen] = useState(false);
  const undoable = useStore((s) => !item.reversed && canUndo(s.threads.find((t) => t.id === threadId), item.id));
  return (
    <div className="relative text-sm">
      <Clip top={9} solid />
      <div className="flex min-h-7 items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 rounded text-left hover:text-soft">
          <span className="font-medium">Kept this version. {some(item.files.length)} brought into {item.project}</span> <CaretRight size={12} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        {undoable && <button type="button" onClick={() => useStore.setState({ undoing: { threadId, itemId: item.id } })} className="h-7 rounded-md px-2 font-medium hover:bg-ink/8">Undo</button>}
      </div>
      {open && <ul className="mt-2 rounded-lg bg-sunk px-4 py-3 font-mono text-[13px] leading-relaxed break-all select-text">{item.files.map((f) => <li key={f}>{f}</li>)}</ul>}
    </div>
  );
}

/** Picks who looks at the changes. Only below the last turn, once it changed something. */
function AskAnother({ threadId, endId }: { threadId: string; endId: string }) {
  const able = useStore((s) => { const t = s.threads.find((t) => t.id === threadId); return t?.items.findLast((i) => i.kind === "end")?.id === endId && canReview(t); });
  if (!able) return null;
  const to = whoToAsk(threadById(threadId));
  return <AgentPicker trigger="Second opinion" note="Another model looks at what changed. It gets your messages but not the replies, so it uses few tokens." agentId={to?.agentId ?? ""} model={to?.model ?? ""} onPick={(agentId, model) => secondOpinion(threadId, { agentId, model })} />;
}

const OPINION = { pass: "No problems found", problems: "Found problems", unclear: "Couldn't tell if it's right" };

/** What another model said about the changes. */
function SecondOpinion({ item, threadId }: Shown<"review">) {
  const color = useStore((s) => s.agents.find((a) => a.id === item.agentId)?.color);
  const running = item.state === "running";
  const done = item.state === "done";
  return (
    <div className="relative rounded-xl px-4 py-3 text-sm ring-1 ring-line">
      <Clip color={color} top={18} solid={done} />
      <div className="flex min-h-7 flex-wrap items-center gap-x-2">
        <h3 className="font-semibold">Second opinion</h3>
        <span className="text-soft">from {item.model}</span>
        <span className={`ml-auto font-medium ${item.verdict === "problems" || item.state === "failed" ? "text-cut" : ""}`}>{running ? <WorkingText>Looking at the changes</WorkingText> : done ? OPINION[item.verdict ?? "unclear"] : item.state === "failed" ? "Didn't work" : "Stopped"}</span>
        {running && <><span className="text-soft tabular-nums"><Since at={item.startedAt} /></span><button type="button" onClick={() => stopReview(threadId, item.id)} className="h-7 rounded-md px-2 text-[13px] font-medium hover:bg-ink/8">Stop</button></>}
      </div>
      {item.text && <div className={`prose-agent ${done ? "mt-2" : "mt-1 text-soft"}`}><Prose text={item.text} live={running} /></div>}
      {done && (
        <div className="mt-3 flex items-center gap-2">
          {item.verdict !== "pass" && !item.sent && <Button onClick={() => sendReview(threadId, item)}>Have it fixed</Button>}
          {item.sent && <span className="text-[13px] text-soft">Sent to the chat's agent</span>}
          <CopyButton label="Copy second opinion" text={() => item.text} />
          <span className="ml-auto text-[13px] text-soft">Took {duration(item.seconds ?? 0)}{item.tokens && `, ${count(totalOf(item.tokens))} tokens`}</span>
        </div>
      )}
    </div>
  );
}

function Undone({ item, threadId }: Shown<"undo">) {
  const [open, setOpen] = useState(false);
  const busy = useStore((s) => ["working", "waiting"].includes(s.threads.find((t) => t.id === threadId)?.status ?? ""));
  return (
    <div className="relative text-sm">
      <Clip top={9} />
      <div className="flex min-h-7 items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 rounded text-soft hover:text-ink">
          <span className="font-medium">{item.redo ? "Redid" : "Undid"} changes to {some(item.files.length)}</span> <CaretRight size={12} className={`transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        {!item.reversed && !busy && <button type="button" onClick={() => useStore.setState({ undoing: { threadId, itemId: item.id } })} className="h-7 rounded-md px-2 font-medium hover:bg-ink/8">{item.redo ? "Undo" : "Redo"}</button>}
      </div>
      {item.failed && <p className="mt-1 leading-relaxed text-cut">Left as they were, because they're in use or were just edited: <span className="font-mono text-[13px] break-all">{item.failed.join(", ")}</span></p>}
      {open && <ul className="mt-2 rounded-lg bg-sunk px-4 py-3 font-mono text-[13px] leading-relaxed break-all select-text">{item.files.map((f) => <li key={f}>{f}</li>)}</ul>}
    </div>
  );
}

function Shell({ item, threadId }: Shown<"shell">) {
  const output = useRef<HTMLPreElement>(null);
  const running = item.state === "running";
  useLayoutEffect(() => {
    if (running) output.current?.scrollTo({ top: output.current.scrollHeight });
  }, [item.output]);
  return (
    <div className="group relative rounded-xl bg-sunk">
      <Clip color={item.state === "failed" ? "var(--cut)" : undefined} top={14} />
      <div className="flex min-h-10 items-center gap-3 py-1.5 pr-2 pl-4">
        <p className="min-w-0 flex-1 font-mono text-[13px] break-words whitespace-pre-wrap select-text"><span className="text-soft">$ </span>{item.command}</p>
        {running ? <button type="button" onClick={() => stopShell(threadId, item.id)} className="h-7 rounded-md px-2 text-[13px] font-medium hover:bg-ink/8">Stop</button> : item.output && <CopyButton label="Copy output" text={() => item.output.trimEnd()} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />}
        {item.state !== "done" && <span className={`pr-2 text-[13px] ${item.state === "failed" ? "font-medium text-cut" : "text-soft"}`}>{running ? <WorkingText /> : item.state === "failed" ? "Failed" : "Stopped"}</span>}
      </div>
      {item.output && <pre ref={output} className="max-h-80 overflow-auto border-t border-line px-4 py-3 font-mono text-[13px] leading-relaxed whitespace-pre-wrap select-text">{item.output.trimEnd()}</pre>}
    </div>
  );
}

const CHECKS = { running: "Running the checks", done: "Checks passed", failed: "Checks failed", stopped: "Checks didn't finish" };
const SETUP = { running: "Getting this copy ready", done: "This copy is ready", failed: "Couldn't get this copy ready", stopped: "Setup didn't finish" };

/** The project's checks, or what gets a separate copy ready. The app runs both itself. */
function Checks({ item, threadId }: Shown<"shell">) {
  const [open, setOpen] = useState(false);
  const failed = item.state === "failed";
  const running = item.state === "running";
  const where = item.where && partsOf(threadById(threadId)!).find((p) => p.path === item.where)?.name;
  return (
    <div className="relative text-sm">
      <Clip color={failed ? "var(--cut)" : undefined} top={5} solid={item.state === "done"} />
      <div className="flex items-center gap-2 text-soft">
        <button type="button" aria-expanded={open} disabled={!item.output.trim()} onClick={() => setOpen(!open)} className="flex min-w-0 items-center gap-2 rounded text-left enabled:hover:text-ink">
          <span className={`shrink-0 font-medium ${failed ? "text-cut" : "text-ink"}`}>{(item.setup ? SETUP : CHECKS)[item.state]}{where && `, ${where}`}</span>
          <span className="min-w-0 truncate font-mono text-[13px]">{item.command.replaceAll("\n", " && ")}</span>
          {item.output.trim() && <CaretRight size={12} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />}
        </button>
        {!!item.seconds && <span className="shrink-0 text-[13px]">{duration(item.seconds)}</span>}
        {running && <button type="button" onClick={() => skipChecks(threadId)} className="-my-1 h-7 shrink-0 rounded-md px-2 text-[13px] font-medium text-ink hover:bg-ink/8">Skip</button>}
      </div>
      {item.sentTo && <p className="mt-1 text-soft">{item.sentTo} was asked to fix this.</p>}
      {open && <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-sunk px-4 py-3 font-mono text-[13px] leading-relaxed whitespace-pre-wrap select-text">{item.output.trim()}</pre>}
    </div>
  );
}

const DOING = { plan: ["Planning", "Planned"], code: ["Coding", "Coded"], fix: ["Fixing", "Fixed"], check: ["Checking", "Checked"] };
const VERDICT = { pass: "No problems found", problems: "Found problems", unclear: "Couldn't tell if it's right" };

function Step({ item, threadId }: Shown<"step">) {
  const undoable = useStore((s) => !!item.saves && canUndo(s.threads.find((t) => t.id === threadId), item.id));
  const [doing, did] = DOING[item.fixing ? "fix" : item.role];
  return (
    <div className="relative pt-5 text-sm">
      <Clip top={25} solid turn />
      <div className="flex items-baseline gap-2">
      <h3 className="font-semibold">{item.answered ? "Answered" : item.state === "done" ? did : doing}</h3>
      <span className="text-soft">with {item.model}{item.state === "stopped" && ", not finished"}</span>
      {item.verdict && <span className={`ml-auto font-medium ${item.verdict === "pass" ? "" : "text-cut"}`}>{VERDICT[item.verdict]}</span>}
      </div>
      {item.changed && (
        <p className="mt-1 leading-relaxed text-soft">
          Files changed during the check: <span className="font-mono text-[13px] break-all">{item.changed.slice(0, 5).join(", ")}</span>{item.changed.length > 5 && ` and ${item.changed.length - 5} more`}
          {undoable && <button type="button" onClick={() => useStore.setState({ undoing: { threadId, itemId: item.id } })} className="ml-1 rounded-md px-2 py-0.5 font-medium text-ink hover:bg-ink/8">Undo</button>}
        </p>
      )}
    </div>
  );
}

function Ask({ item, threadId }: Shown<"ask">) {
  const plan = item.tool === "ExitPlanMode";
  const open = item.state === "open";
  const [error, setError] = useState("");
  const team = item.tool === "TeamPlan";
  const answer = async (allow: boolean) => {
    if (team) return decidePlan(threadId, allow) ? undefined : setError("This task has already ended.");
    const run = runOf(threadId);
    if (!run) return setError("This agent has already finished.");
    await answerAsk(run, threadId, item, allow).catch((e) => setError(String(e)));
  };
  if (!open)
    return (
      <p className="flex gap-2 text-sm text-soft">
        <span className="shrink-0 font-medium">{{ allowed: "You allowed", denied: "You declined", expired: "No answer given to" }[item.state as "allowed"]}</span>
        <span className="truncate font-mono text-[13px]">{plan || team ? "the plan" : item.detail || item.label}</span>
      </p>
    );
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 420, damping: 32 }} className="relative rounded-xl bg-raised p-4 shadow-lift ring-1 ring-line">
      <Clip top={20} solid />
      <p className="font-semibold">{team ? "Go ahead with this plan?" : plan ? "Ready to go ahead with this plan?" : item.label === "Run" ? "Run this command?" : item.label === "Edit" || item.label === "Write" ? "Change this file?" : `Allow ${item.label}?`}</p>
      {item.helper && <p className="mt-1 text-sm text-soft">Asked by the subagent working on "{item.helper}"</p>}
      {team ? <p className="mt-1 text-sm text-soft">If you'd like it changed, stop here and say what's different.</p> : plan ? (
        <div className="prose-agent mt-3 max-h-96 overflow-y-auto"><Prose text={item.detail} /></div>
      ) : (
        <pre className="mt-3 max-h-60 overflow-auto rounded-lg bg-sunk px-4 py-3 font-mono text-[13px] whitespace-pre-wrap select-text">{item.detail}</pre>
      )}
      <div className="mt-4 flex items-center gap-2">
        <Button solid onClick={() => answer(true)}>{plan || team ? "Go ahead" : "Allow"}</Button>
        <Button onClick={() => answer(false)}>{team ? "Stop here" : plan ? "Keep planning" : "Decline"}</Button>
        {error && <span className="text-sm text-cut">{error}</span>}
      </div>
    </motion.div>
  );
}

/** What was asked, and what you said. While it's open, it's asked where the message box is. */
function Questions({ item }: { item: Extract<Item, { kind: "question" }> }) {
  if (item.state === "open") return <p role="status" className="text-sm text-soft">Waiting for your answer</p>;
  return (
    <dl className="space-y-2 text-sm">
      {readQuestions(item.input).map((q) => (
        <div key={q.question}>
          <dt className="text-soft">{q.question}</dt>
          <dd className="font-medium break-words select-text">{item.answers?.[q.question] ?? (item.state === "answered" ? "Skipped" : "No answer given")}</dd>
        </div>
      ))}
    </dl>
  );
}
