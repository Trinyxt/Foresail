import { useEffect, useState } from "react";
import { qr } from "../lib/qr";
import { endInvite, RELAY, removePhone, setRemote, startInvite, useRemote } from "../lib/remote";
import { ago, Button, CopyButton, Switch } from "./ui";

const HINT = {
  off: "Read and answer your chats from your phone while they run on this PC",
  connecting: "Connecting. It keeps trying by itself.",
  connected: "Connected. Your phone can reach this PC while Foresail is open.",
  elsewhere: "Another copy of Foresail took over the connection. Switch this off and on to take it back.",
};

export function RemotePage() {
  const { on, state, phones, invite } = useRemote();
  const [error, setError] = useState("");
  const tryTo = (what: () => unknown) => {
    setError("");
    Promise.resolve().then(what).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };
  // A code nobody is looking at shouldn't keep working.
  useEffect(() => endInvite, []);
  if (!RELAY) return <p className="text-sm text-soft">Remote control isn't available in this version yet.</p>;
  return (
    <>
      <div className="flex min-h-13 items-center gap-4 pb-4">
        <div className="min-w-0 flex-1 text-sm" role="status">
          <p>Use Foresail from your phone</p>
          <p className="text-[13px] leading-snug text-soft">{HINT[state]}</p>
        </div>
        <Switch label="Use Foresail from your phone" on={on} onChange={(v) => tryTo(() => setRemote(v))} />
      </div>
      {error && <p role="alert" className="pb-3 text-sm text-cut">{error}</p>}
      {on && (
        <section className="border-t border-line py-4">
          {invite ? <Invite link={invite.link} until={invite.until} /> : (
            <div className="flex items-center gap-4">
              <h4 className="flex-1 text-sm font-semibold">{phones.length ? "Your phones" : "No phones yet"}</h4>
              <Button solid={!phones.length} disabled={state !== "connected"} onClick={() => tryTo(startInvite)}>Add a phone</Button>
            </div>
          )}
          {phones.length > 0 && (
            <ul className="mt-2">
              {phones.map((p) => (
                <li key={p.id} className="flex min-h-13 items-center gap-4 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{p.name}</p>
                    <p className="text-[13px] text-soft">{p.here ? "Connected now" : ago(p.added) === "now" ? "Added just now" : `Added ${ago(p.added)} ago`}</p>
                  </div>
                  <Button aria-label={`Remove ${p.name}`} onClick={() => tryTo(() => removePhone(p.id))}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="mt-auto border-t border-line pt-4 text-[13px] leading-relaxed text-soft">
        A phone you add can read your chats, send messages, start chats and allow commands. Your chats are encrypted between it and this PC, so the server that connects them can't read them.
      </p>
    </>
  );
}

function Invite({ link, until }: { link: string; until: number }) {
  const [left, setLeft] = useState(until - Date.now());
  useEffect(() => {
    const timer = setInterval(() => (Date.now() < until ? setLeft(until - Date.now()) : endInvite()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const code = qr(link);
  const size = code.length + 8;
  return (
    <div className="flex items-center gap-6">
      {/* Always dark on white, since some cameras can't read it the other way round. */}
      <svg role="img" aria-label="QR code for your phone" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-52 shrink-0 rounded-xl bg-white">
        <path fill="#14181a" d={code.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join("")} />
      </svg>
      <div className="min-w-0 text-sm">
        <h4 className="font-semibold">Scan this with your phone's camera</h4>
        <p className="mt-1 leading-relaxed text-soft">Then open the link it finds. It works for one phone, for another {Math.max(1, Math.ceil(left / 60_000))} min. Don't share it: anyone who opens it first can use your chats.</p>
        <div className="mt-4 flex items-center gap-2">
          <Button onClick={endInvite}>Cancel</Button>
          <CopyButton label="Copy the link" text={() => link} />
        </div>
      </div>
    </div>
  );
}
