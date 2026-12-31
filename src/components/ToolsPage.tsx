import { useEffect, useState, type ReactNode } from "react";
import { allTools, checkTools } from "../lib/claude";
import { setSettings, uid, usePick, useStore } from "../lib/store";
import { codexKey, IDLE, problemWithTool, removeTool, saveTool, shareClaudeTool, takesTools, toolOn, unusedTools } from "../lib/tools";
import type { SharedTool, Tool } from "../lib/types";
import { Field, field } from "./AgentsPage";
import { Group, Row } from "./Settings";
import { Button, Popover, Option, Switch } from "./ui";
import { CaretDown } from "@phosphor-icons/react";

const STATUS: Record<string, string> = { connected: "Connected", failed: "Didn't connect", "needs-auth": "Needs you to sign in", pending: "Connecting", disabled: "Turned off in Claude Code" };

const turn = (names: string[], on: boolean) => setSettings({ tools: { ...useStore.getState().settings.tools, ...Object.fromEntries(names.map((n) => [n, on])) } });
const said = (name: string) => name.replace(/^(claude\.ai|codex) /, "").replace(/^plugin:([^:]+):(.+)$/, "$2, from $1");
const list = (names: string[]) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);

/** What agents can use besides what they come with. */
export function ToolsPage() {
  const { settings, tools, extras, checkingTools, toolLog, agents, found } = usePick("settings", "tools", "extras", "checkingTools", "toolLog", "agents", "found");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const { shared } = settings;
  const all = allTools(tools, extras.tools).filter((t) => extras.tools.includes(t.name) || !shared.some((s) => s.name === t.name));
  // Tools from the Claude account are only known once it has connected.
  useEffect(() => {
    if (!useStore.getState().tools.some((t) => t.status === "connected")) checkTools(true);
  }, []);
  const unused = unusedTools();
  const share = (name: string) => (setError(""), shareClaudeTool(name).catch((e) => setError(e instanceof Error ? e.message : String(e))));

  const about = (key: string, status?: string) => {
    const log = toolLog[key];
    return [status && STATUS[status], log && (log.idle >= IDLE ? `Not used in the last ${log.idle} messages` : log.uses ? `Used in ${log.uses} ${log.uses === 1 ? "message" : "messages"}` : "")].filter(Boolean).join(". ") || undefined;
  };
  const row = (key: string, on: boolean, status?: string, more?: ReactNode) => (
    <Row key={key} name={said(key)} hint={about(key, status)}>
      <div className="flex items-center gap-2">
        {more}
        <Switch label={said(key)} on={on} onChange={(now) => turn([key], now)} />
      </div>
    </Row>
  );
  const isShared = (name: string) => shared.some((s) => s.name === name);
  const claude = (t: Tool) => row(t.name, toolOn(t.name, settings.tools), t.status);
  const mine = all.filter((t) => extras.tools.includes(t.name) && !isShared(t.name));
  const account = all.filter((t) => t.name.startsWith("claude.ai "));
  const plugins = all.filter((t) => !extras.tools.includes(t.name) && !t.name.startsWith("claude.ai "));
  const codex = extras.codex.filter((t) => t.on && !isShared(t.name) && /^[\w-]+$/.test(t.name));
  const left = agents.filter((a) => found[a.command] && !takesTools(a)).map((a) => a.name);
  const own = agents.some((a) => a.driver === "codex" && found[a.command]);

  return (
    <>
      <div className="mb-4 flex items-start gap-4">
        <p className="flex-1 text-sm text-soft">What agents can use besides their own abilities. Fewer is better: each one that's on can cost tokens in every message, and with a lot on, agents pick the wrong one more often.</p>
        <Button disabled={checkingTools} onClick={() => checkTools(true)}>{checkingTools ? "Checking" : "Check connections"}</Button>
      </div>
      {unused.length > 0 && (
        <div role="status" className="mb-4 flex items-center gap-4 rounded-lg bg-ground py-2.5 pr-2.5 pl-4 text-sm">
          <p className="flex-1 leading-snug">{unused.length <= 3 ? `${list(unused.map(said))} ${unused.length === 1 ? "hasn't" : "haven't"}` : `${unused.length} tools haven't`} been used in {IDLE} messages or more.</p>
          <Button onClick={() => turn(unused, false)}>{unused.length === 1 ? "Turn it off" : "Turn them off"}</Button>
        </div>
      )}
      <Group title="For every agent">
        <p className="mb-1 text-[13px] leading-snug text-soft">Set up once here.{left.length ? ` ${list(left)} can't be given tools by another app, so add them there instead.` : ""}</p>
        {shared.map((t) =>
          editing === t.id ? (
            <ToolForm key={t.id} tool={t} onDone={() => setEditing(null)} />
          ) : (
            row(t.name, toolOn(t.name, settings.tools, shared), tools.find((r) => r.name === t.name)?.status, <Button onClick={() => setEditing(t.id)} aria-label={`Edit ${t.name}`}>Edit</Button>)
          ),
        )}
        {editing === "new" ? (
          <ToolForm tool={{ id: uid(), name: "", command: "", args: [], secrets: [] }} isNew onDone={() => setEditing(null)} />
        ) : (
          <div className="mt-2 flex items-center gap-2">
            <Button onClick={() => setEditing("new")}>Add a tool</Button>
            {mine.length > 0 && (
              <Popover label="Copy one from Claude" up={false} width={280} trigger={<>Copy one from Claude <CaretDown size={11} /></>}>
                {(close) => mine.map((t) => <Option key={t.name} onSelect={() => (close(), share(t.name))}>{t.name}</Option>)}
              </Popover>
            )}
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-cut">{error}</p>}
      </Group>
      <Group title="Web search">
        <Row name="Search for other models" hint="Services you added usually can't search the web for models that aren't Claude. Foresail does it for them with Exa, which gets to see what's searched for.">
          <Switch label="Search for other models" on={settings.webSearch} onChange={(webSearch) => setSettings({ webSearch })} />
        </Row>
      </Group>
      <Group title="Tokens">
        <Row name="Keep tools short" hint="Models from your own keys and OpenCode get a short version of the tools above, and look up the rest when they need it. Claude's and Codex's own models already work this way.">
          <Switch label="Keep tools short" on={settings.shortTools} onChange={(shortTools) => setSettings({ shortTools })} />
        </Row>
      </Group>
      {mine.length > 0 && <Group title="Only Claude, on this computer">{mine.map(claude)}</Group>}
      {account.length > 0 && <Group title="Only Claude, from your account">{account.map(claude)}</Group>}
      {plugins.length > 0 && <Group title="Only Claude, from plugins">{plugins.map(claude)}</Group>}
      {own && codex.length > 0 && <Group title="Only Codex">{codex.map((t) => row(codexKey(t.name), settings.tools[codexKey(t.name)] !== false))}</Group>}
    </>
  );
}

function ToolForm({ tool, isNew, onDone }: { tool: SharedTool; isNew?: boolean; onDone: () => void }) {
  const shared = useStore((s) => s.settings.shared);
  const [t, setT] = useState(tool);
  const [web, setWeb] = useState(tool.url !== undefined);
  const [line, setLine] = useState([tool.command, ...(tool.args ?? []).map((a) => (/[\s"]/.test(a) || !a ? `"${a.replaceAll('"', '\\"')}"` : a))].filter(Boolean).join(" "));
  const [keys, setKeys] = useState<{ name: string; value: string; saved?: boolean }[]>(tool.secrets.map((name) => ({ name, value: "", saved: true })));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change = (at: number, k: Partial<(typeof keys)[number]>) => setKeys(keys.map((x, i) => (i === at ? { ...x, ...k } : x)));

  const save = async () => {
    const named = keys.map((k) => ({ ...k, name: k.name.trim() })).filter((k) => k.name || k.value);
    // Quoted parts stay together, the way a terminal would have it.
    const words = [...line.matchAll(/"((?:\\"|[^"])*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replaceAll('\\"', '"') : m[2]));
    const next: SharedTool = { id: t.id, name: t.name.trim(), ...(web ? { url: (t.url ?? "").trim() } : { command: words[0] ?? "", args: words.slice(1) }), secrets: named.map((k) => k.name) };
    const problem = problemWithTool(next, shared) ?? (named.some((k) => !k.name) ? "Every key needs a name." : new Set(next.secrets).size < named.length ? "Two of the keys have the same name." : named.find((k) => !k.value && !(k.saved && tool.secrets.includes(k.name))) ? "Fill in every key, or remove it." : web && named.some((k) => !/^[\w-]+$/.test(k.name)) ? "A header's name can only have letters, numbers and dashes." : !web && named.some((k) => !/^\w+$/.test(k.name)) ? "A key's name can only have letters, numbers and underscores." : undefined);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await saveTool(next, Object.fromEntries(named.filter((k) => k.value).map((k) => [k.name, k.value])));
      onDone();
      checkTools(true);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <form className="my-3 space-y-5 rounded-xl bg-ground/60 p-5 ring-1 ring-line ring-inset" onSubmit={(e) => (e.preventDefault(), save())}>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">What it is</legend>
        <div className="flex gap-1 rounded-lg bg-ground p-1">
          {[false, true].map((w) => (
            <button key={String(w)} type="button" aria-pressed={web === w} onClick={() => setWeb(w)} className="h-8 flex-1 rounded-md text-sm font-medium text-soft transition-colors hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink">{w ? "A service on the web" : "A program on this computer"}</button>
          ))}
        </div>
      </fieldset>
      <Field label="Name"><input autoFocus required spellCheck={false} placeholder="notes" className={field} value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></Field>
      {web ? (
        <Field label="Address" hint="The one its documentation gives for MCP."><input required spellCheck={false} placeholder="https://example.com/mcp" className={field} value={t.url ?? ""} onChange={(e) => setT({ ...t, url: e.target.value })} /></Field>
      ) : (
        <Field label="Command" hint="The MCP command from its documentation. Don't put keys in here."><input required spellCheck={false} placeholder="npx -y some-tool" className={`${field} font-mono`} value={line} onChange={(e) => setLine(e.target.value)} /></Field>
      )}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{web ? "Headers" : "Keys"}</legend>
        <p className="mb-2 text-[13px] leading-snug text-soft">Kept in Windows Credential Manager. The agent that uses the tool can see them.</p>
        <ul className="space-y-2">
          {keys.map((k, i) => (
            <li key={i} className="flex gap-2">
              <input aria-label="Name" spellCheck={false} placeholder={web ? "Authorization" : "API_KEY"} className={`${field} font-mono`} value={k.name} readOnly={k.saved} onChange={(e) => change(i, { name: e.target.value })} />
              <input aria-label={`Value of ${k.name || "this key"}`} type="password" autoComplete="off" spellCheck={false} placeholder={k.saved ? "Saved" : web ? "Bearer abc123" : ""} className={field} value={k.value} onChange={(e) => change(i, { value: e.target.value })} />
              <Button onClick={() => setKeys(keys.filter((_, n) => n !== i))} aria-label={`Remove ${k.name || "this key"}`}>Remove</Button>
            </li>
          ))}
        </ul>
        <Button className={keys.length ? "mt-2" : ""} onClick={() => setKeys([...keys, { name: "", value: "" }])}>{web ? "Add a header" : "Add a key"}</Button>
      </fieldset>
      {error && <p role="alert" className="text-sm leading-snug text-cut">{error}</p>}
      <div className="flex gap-2">
        <Button solid type="submit" disabled={busy}>{isNew ? "Add tool" : "Save changes"}</Button>
        <Button onClick={onDone}>Cancel</Button>
        {!isNew && <Button className="ml-auto text-cut" onClick={() => (onDone(), removeTool(tool))}>Remove</Button>}
      </div>
    </form>
  );
}
