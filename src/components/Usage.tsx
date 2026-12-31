import { Fragment, useEffect, useState } from "react";
import { useStore, usePick } from "../lib/store";
import type { Head, Limit, SavedReset } from "../lib/types";
import { whatFills, type Filling } from "../lib/filling";
import { addTokens, count, refreshUsage, resetsLeft, totalOf } from "../lib/usage";
import { setBudget, shrink, tokensIn } from "../lib/workflows";
import { roomOf } from "../lib/providers";
import { openSettings } from "./Settings";
import { Button, Dot, Popover, when } from "./ui";

/** Far enough away, the day of the week could be any week's. */
const ends = (at: number) => (at - Date.now() < 6 * 86_400_000 ? when(at) : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" }));

function SavedResets({ saved }: { saved: SavedReset[] | undefined }) {
  const { left, next } = resetsLeft(saved);
  if (!left) return null;
  return (
    <p className="mt-2.5">
      {left} saved {left === 1 ? "reset" : "resets"}
      {next && <span className="text-soft">, {left === 1 ? "expires" : "next expires"} {ends(next)}</span>}
    </p>
  );
}

// Once it has reset, the old number no longer means anything.
const usedOf = (l: Limit) => (l.resetsAt && l.resetsAt < Date.now() ? 0 : Math.min(100, Math.round(l.used)));

function Bar({ used, color }: { used: number; color: string }) {
  return (
    <span aria-hidden className="block h-[3px] min-w-0 flex-1 overflow-hidden rounded-full bg-ink/12">
      <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${used}%`, background: used >= 90 ? "var(--cut)" : color }} />
    </span>
  );
}

/** The limit each account will run into first. All of them are one click away. */
export function UsageMeters() {
  const { agents, limits, resets } = usePick("agents", "limits", "resets");
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && refreshUsage(), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  const shown = agents.filter((a) => limits[a.id]?.length);
  if (!shown.length) return null;
  return (
    <div className="mx-2 mb-2 shrink-0">
      <Popover
        label="Usage limits"
        wide="tall"
        width={284}
        onOpen={() => refreshUsage(true)}
        trigger={
          <span className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5 text-left text-[13px]">
            {shown.map((a) => {
              // Its own models come first. Limits on other companies' are in the panel.
              const first = limits[a.id].filter((l) => l.group === limits[a.id][0].group).reduce((most, l) => (usedOf(l) > usedOf(most) ? l : most));
              const used = usedOf(first);
              return (
                <Fragment key={a.id}>
                  <span className="max-w-24 truncate font-medium text-ink">{a.name}</span>
                  <Bar used={used} color={a.color} />
                  <span className={`text-right tabular-nums ${used >= 90 ? "text-cut" : ""}`}>{used >= 100 && first.resetsAt ? `Back ${when(first.resetsAt)}` : `${used}% of ${first.span === "week" ? "week" : "5 hours"}`}</span>
                </Fragment>
              );
            })}
          </span>
        }
      >
        {() => (
          <div className="space-y-4 p-2.5 text-[13px]">
            {shown.map((a) => (
              <section key={a.id} aria-label={a.name}>
                <h3 className="mb-1.5 text-sm font-medium">{a.name}</h3>
                <ul className="space-y-2.5">
                  {limits[a.id].map((l, i, all) => {
                    const used = usedOf(l);
                    return (
                      <li key={`${l.group} ${l.span}`}>
                        {i > 0 && l.group !== all[i - 1].group && <p className="pt-1 pb-1.5 text-soft">{l.group}</p>}
                        <span className="flex justify-between gap-3">
                          <span className="min-w-0 truncate">{l.span === "week" ? "Week" : "5 hours"}{l.resetsAt && l.resetsAt > Date.now() && <span className="text-soft"> resets {when(l.resetsAt)}</span>}</span>
                          <span className={`shrink-0 tabular-nums ${used >= 90 ? "text-cut" : ""}`}>{used}%</span>
                        </span>
                        <span className="mt-1.5 flex"><Bar used={used} color={a.color} /></span>
                      </li>
                    );
                  })}
                </ul>
                <SavedResets saved={resets[a.id]} />
              </section>
            ))}
          </div>
        )}
      </Popover>
    </div>
  );
}

/** How many tokens a chat may use before it stops to ask. */
function Budget({ thread }: { thread: Head }) {
  const [text, setText] = useState(thread.budget ? count(thread.budget).replace(/\.0(?=[kM])/, "") : "");
  const most = tokensIn(text);
  const wrong = !!text.trim() && !most;
  // What's shown is rounded, so leaving it alone mustn't change what was set.
  const save = () => !wrong && (most ? count(most) !== (thread.budget && count(thread.budget)) : thread.budget) && setBudget(thread.id, most);
  return (
    <label className="mt-3 flex items-center gap-3 border-t border-line pt-3 text-sm">
      <span className="flex-1">
        Stop and ask me at
        <span className={`block text-[13px] leading-snug ${wrong ? "text-cut" : "text-soft"}`}>{wrong ? "Type a number like 500k or 2M." : "For this chat, in total."}</span>
      </span>
      <input value={text} placeholder="No limit" spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} className="h-9 w-28 rounded-lg bg-ground px-3 text-right tabular-nums ring-1 ring-line ring-inset select-text placeholder:text-soft focus:ring-ink/50" />
    </label>
  );
}

/** What takes up the room, largest first, and where to do something about it. */
function Fills({ thread, color, close }: { thread: Head; color: string; close: () => void }) {
  const [it, setIt] = useState<Filling | "looking" | "failed">();
  if (!it) return <Button className="mt-2.5" onClick={() => (setIt("looking"), whatFills(thread.id).then(setIt, () => setIt("failed")))}>See what uses them</Button>;
  if (typeof it === "string") return <p role="status" className="mt-2.5 text-[13px] text-soft">{it === "looking" ? "Counting…" : "This couldn't be counted. Try again after the next message."}</p>;
  const most = it.parts[0]?.tokens ?? 1;
  return (
    <div className="mt-3">
      <ul className="space-y-2 text-[13px]">
        {it.parts.map((p) => (
          <li key={p.id}>
            <span className="grid grid-cols-[1fr_5rem_3.25rem] items-center gap-3"><span className="truncate">{p.name}</span><span className="flex"><Bar used={Math.min(89, (p.tokens / most) * 89)} color={color} /></span><span className="text-right tabular-nums">{count(p.tokens)}</span></span>
            {p.tip && p.page && <button type="button" onClick={() => (close(), openSettings(p.page!))} className="mt-0.5 block text-left leading-snug text-soft underline decoration-ink/25 underline-offset-2 hover:text-ink">{p.tip}</button>}
          </li>
        ))}
      </ul>
      {it.biggest.length > 0 && (
        <>
          <p className="mt-3 text-[13px] text-soft">Longest steps</p>
          <ul className="mt-1 space-y-1 text-[13px]">{it.biggest.map((s) => <li key={s.id} className="flex justify-between gap-3"><span className="truncate" title={s.name}>{s.name}</span><span className="tabular-nums">{count(s.tokens)}</span></li>)}</ul>
        </>
      )}
      {!it.exact && <p className="mt-2.5 text-[13px] leading-snug text-soft">Worked out from the chat, so these are close and not exact.</p>}
    </div>
  );
}

const AROUND = 2 * Math.PI * 6.5;

/** How full the chat is, next to the message box. */
export function ContextRing({ thread }: { thread: Head }) {
  const agent = useStore((s) => s.agents.find((a) => a.id === thread.agentId));
  const at = useStore((s) => s.settings.compactAt);
  // Again once the sizes are in.
  useStore((s) => s.catalogs[thread.agentId]);
  if (agent?.driver !== "claude" && agent?.driver !== "codex") return null;
  const { size, room: said } = thread.filled?.[agent.id] ?? { size: 0 };
  const room = Math.min(roomOf(agent, thread.model) || Infinity, said || Infinity);
  const known = Number.isFinite(room);
  const used = known ? Math.min(100, Math.round((size / room) * 100)) : 0;
  const title = !size ? "Context, nothing read yet" : known ? `Context, ${used}% used` : `Context, ${count(size)} tokens used`;
  return (
    <Popover
      label={title}
      align="right"
      width={320}
      trigger={
        <svg viewBox="0 0 16 16" aria-hidden className="size-4 -rotate-90">
          <title>{title}</title>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.25" opacity=".25" />
          {used > 0 && <circle cx="8" cy="8" r="6.5" fill="none" stroke={used >= 90 ? "var(--cut)" : "currentColor"} strokeWidth="2.25" strokeLinecap="round" strokeDasharray={`${(AROUND * used) / 100} ${AROUND}`} className="transition-[stroke-dasharray] duration-500" />}
        </svg>
      }
    >
      {(close) => (
        <div className="p-2.5">
          <p className="flex justify-between gap-3 text-sm"><span className="font-medium">Context{known && size > 0 && `, ${used}% used`}</span><span className="tabular-nums">{count(size)}{known && ` of ${count(room)}`}</span></p>
          {known && <span className="mt-2 flex"><Bar used={used} color={agent.color} /></span>}
          <p className="mt-2.5 text-[13px] leading-snug text-soft">
            {size ? "What the agent reads again for every step. " : "This fills up once the agent has replied. "}
            {at && at < room ? `At about ${count(at)}, it shrinks to a short summary by itself.` : "When it's nearly full, it shrinks to a short summary by itself."}
          </p>
          {size > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 *:[div]:w-full">
              <Fills thread={thread} color={agent.color} close={close} />
              <Button className="mt-2.5" onClick={() => (close(), shrink(thread.id))}>Shrink now</Button>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}

/** Tokens used in one thread, by agent. */
export function TokenCounter({ thread }: { thread: Head }) {
  const agents = useStore((s) => s.agents);
  const used = Object.entries(thread.used ?? {});
  if (!used.length && !thread.budget) return null;
  const filled = thread.filled?.[thread.agentId];
  const now = agents.find((a) => a.id === thread.agentId);
  const all = used.reduce((sum, [, t]) => addTokens(sum, t), { fresh: 0, reused: 0, written: 0 });
  const rows = [...used.map(([id, t]) => ({ id, agent: agents.find((a) => a.id === id), t })), ...(used.length > 1 ? [{ id: "all", agent: undefined, t: all }] : [])];
  return (
    <Popover label="Tokens used in this chat" up={false} align="right" width={360} trigger={<span className="tabular-nums">{count(totalOf(all))}{thread.budget ? ` of ${count(thread.budget)}` : ""} tokens</span>}>
      {(close) => (
        <div className="p-2.5">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-[13px] text-soft">
              <tr>{["", "New", "Reused", "Written", "Total"].map((h) => <th key={h} scope="col" className="pb-1.5 text-right font-normal first:text-left">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map(({ id, agent, t }) => (
                <tr key={id} className={id === "all" ? "border-t border-line" : ""}>
                  <th scope="row" className="py-1.5 text-left font-medium"><span className="flex items-center gap-1.5">{agent && <Dot color={agent.color} />}{id === "all" ? "Together" : (agent?.name ?? "Removed agent")}</span></th>
                  {[t.fresh, t.reused, t.written, totalOf(t)].map((n, i) => <td key={i} className="py-1.5 text-right last:font-medium">{count(n)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[13px] leading-snug text-soft">The agent reads the conversation again for every step. Those reused tokens cost much less than new ones.</p>
          <Budget thread={thread} />
          {filled && now && (
            <div className="mt-3 border-t border-line pt-3">
              <p className="flex justify-between gap-3 text-sm"><span>{now.name} now reads</span><span className="tabular-nums">{count(filled.size)}{filled.room ? ` of ${count(filled.room)}` : ""} tokens</span></p>
              {!!filled.room && <span className="mt-1.5 flex"><Bar used={Math.min(100, (filled.size / filled.room) * 100)} color={now.color} /></span>}
              <Fills thread={thread} color={now.color} close={close} />
              <div className="mt-2.5 flex items-center gap-3">
                <p className="flex-1 text-[13px] leading-snug text-soft">Shrinking keeps a short summary in its place. You can still read the whole chat here.</p>
                <Button onClick={() => (close(), shrink(thread.id))}>Shrink chat</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}
