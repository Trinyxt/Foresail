import { useCallback, useEffect, useRef, useState } from "react";
import { CLASH, lookOnline, pull, push, standingOf, type Standing } from "../lib/hub";
import { isRemote } from "../lib/places";
import type { Part } from "../lib/spaces";
import { sendTyped } from "../lib/runner";
import { useStore } from "../lib/store";
import { Button, WorkingText } from "./ui";

/** How one of a chat's folders stands against what's online, with buttons to push and pull. */
export function Online({ part, name, threadId, busy, looked }: { part: Part; /** Said when there are several. */ name?: string; threadId: string; busy: boolean; /** A new one each time the panel looks again. `ask` is when someone pressed the button. */ looked: { ask: boolean } }) {
  const [now, setNow] = useState<Standing | null>();
  const [doing, setDoing] = useState("");
  const [note, setNote] = useState("");
  const [clash, setClash] = useState(false);
  const here = useRef(true);
  const publishing = useStore((s) => s.publishing);
  const look = useCallback(() => standingOf(part.path).then((s) => here.current && setNow(s), () => here.current && setNow(undefined)), [part.path]);
  useEffect(() => ((here.current = true), () => void (here.current = false)), []);
  useEffect(() => {
    look();
    lookOnline(part.path, looked.ask).then(look, (e) => looked.ask && here.current && setNote((e as Error).message));
  }, [look, looked, publishing]);

  const run = async (what: "Pushing" | "Pulling", work: () => Promise<unknown>) => {
    setDoing(what);
    setNote("");
    setClash(false);
    try {
      if ((await work()) === "clash") setClash(true);
      else setNote(what === "Pushing" ? "Pushed." : "You have the latest.");
    } catch (e) {
      setNote((e as Error).message);
    }
    await look();
    setDoing("");
  };

  // Nothing to say while it's not known, or when it's on another computer and kept only there.
  if (now === undefined || (!now?.remote && isRemote(part.path))) return null;
  const fresh = !now?.remote;
  const says = fresh ? "Not online yet" : !now.branch ? "Not on a branch" : !now.published ? "This branch isn't online yet" : now.ahead && now.behind ? `${now.ahead} to push, ${now.behind} to pull` : now.ahead ? `${now.ahead} to push` : now.behind ? `${now.behind} to pull` : "Up to date";
  return (
    <div role="group" aria-label={name ? `${name} online` : "Online"} className="border-t border-line py-2.5 pr-3 pl-5 text-sm">
      <div className="flex min-h-9 items-center gap-2">
        <p className="min-w-0 flex-1 leading-snug">
          <span className="block truncate font-medium" title={now?.branch}>{[name, now?.branch].filter(Boolean).join(", ") || "This folder"}</span>
          <span className="block text-[13px] text-soft">{doing ? <WorkingText>{doing}</WorkingText> : says}</span>
        </p>
        {/* A separate copy shares its repository with the project it came from. That one goes first. */}
        {fresh && <Button disabled={busy} onClick={() => useStore.setState({ publishing: part.project?.path ?? part.path })}>Put on GitHub</Button>}
        {!fresh && !!now.behind && <Button disabled={busy || !!doing} onClick={() => run("Pulling", () => pull(part.path))}>Pull</Button>}
        {!fresh && now.branch && now.commits && (!now.published || !!now.ahead) && <Button solid={!now.behind} disabled={busy || !!doing} onClick={() => run("Pushing", () => push(part.path))}>Push</Button>}
      </div>
      {note && <p role="status" className="pt-1 pb-0.5 text-[13px] leading-snug text-soft">{note}</p>}
      {clash && (
        <div role="status" className="flex items-center gap-3 pt-1.5 pb-0.5">
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-soft">You and someone else changed the same lines. Nothing was changed here.</p>
          <Button onClick={() => (setClash(false), sendTyped(threadId, name ? `In ${part.path}: ${CLASH}` : CLASH))}>Have it sorted out</Button>
        </div>
      )}
    </div>
  );
}
