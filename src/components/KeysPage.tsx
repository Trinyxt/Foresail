import { useState } from "react";
import { keysIn, problemWithKey, removeKey, saveKey } from "../lib/keys";
import { threadById, useStore, usePick } from "../lib/store";
import { Field, field } from "./AgentsPage";
import { Select } from "./Select";
import { Row } from "./Settings";
import { Button } from "./ui";

/** Keys agents can use without them being in a chat. */
export function KeysPage() {
  const { projects, view, draft } = usePick("projects", "view", "draft");
  // Whatever you were working on is the likely one.
  const [projectId, setProjectId] = useState(() => (view.page === "thread" ? threadById(view.id)?.projectId : draft.projectId) ?? "");
  const project = projects.find((p) => p.id === projectId);
  const names = useStore(() => keysIn(project?.id ?? "").join(" ")).split(" ").filter(Boolean);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const has = names.includes(name.trim());
  const doing = (what: Promise<unknown>) => (setBusy(true), setError(""), what.catch((e) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)));
  const save = () => {
    const problem = problemWithKey(name.trim(), value);
    if (problem) return setError(problem);
    doing(saveKey(project?.id ?? "", name.trim(), value.trim()).then(() => (setName(""), setValue(""))));
  };
  return (
    <>
      <p className="mb-4 text-sm text-soft">Give agents a key without pasting it into a chat. They're told its name, and the commands and code they run can use it. If one gets printed, Foresail hides it in the chat, but the agent may still have seen it.</p>
      <div className="mb-3 flex items-center gap-3 text-sm">
        <span>Use in</span>
        <Select className="w-60" label="Use in" value={project?.id ?? ""} choices={[{ value: "", name: "Every chat" }, ...projects.map((p) => ({ value: p.id, name: `${p.name}${p.keys?.length ? ` (${p.keys.length})` : ""}`, group: "One project" }))]} onPick={(id) => (setProjectId(id), setError(""))} />
      </div>
      {names.map((n) => (
        <Row key={n} name={n}>
          <div className="flex gap-2">
            <Button disabled={busy} aria-label={`Change ${n}`} onClick={() => (setName(n), setValue(""), setError(""))}>Change</Button>
            <Button disabled={busy} aria-label={`Remove ${n}`} onClick={() => doing(removeKey(project?.id ?? "", n))}>Remove</Button>
          </div>
        </Row>
      ))}
      <form className="mt-3 space-y-4 rounded-xl bg-ground/60 p-5 ring-1 ring-line ring-inset" onSubmit={(e) => (e.preventDefault(), save())}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name"><input required spellCheck={false} autoComplete="off" placeholder="STRIPE_TEST_KEY" className={`${field} font-mono`} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={has ? "New key" : "Key"}><input required type="password" autoComplete="off" spellCheck={false} className={field} value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        </div>
        {error && <p role="alert" className="text-sm leading-snug text-cut">{error}</p>}
        <Button solid type="submit" disabled={busy}>{has ? "Change key" : "Add key"}</Button>
      </form>
      <p className="mt-3 text-[13px] leading-snug text-soft">Kept in Windows Credential Manager. They work from your next message, and stay on this PC, so chats that run on another computer don't get them.</p>
    </>
  );
}
