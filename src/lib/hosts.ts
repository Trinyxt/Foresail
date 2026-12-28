/** Other computers that chats can work on. */
import { native } from "./native";
import { onHost, placeOf } from "./places";
import { setDraft, setSettings, uid, useStore, type SshHost } from "./store";
import type { Project } from "./types";

const asking = new Map<string, ReturnType<typeof native.sshCheck>>();

const keyOf = (host: string) => useStore.getState().settings.sshKeys[host] || null;

/** The desktop side does the connecting, so it has to know which keys were picked, and get its passwords back. */
export async function giveKeys() {
  const { settings, projects } = useStore.getState();
  // They used to be known only by the folders on them.
  if (!settings.sshHosts) for (const host of new Set(projects.flatMap((p) => placeOf(p.path)?.host ?? []))) keepHost(host);
  await Promise.all(Object.entries(settings.sshKeys).map(([host, key]) => native.sshUseKey(host, key)));
  await native.sshRecall(useStore.getState().settings.sshHosts?.map((h) => h.host) ?? []).catch((e) => console.error("Couldn't bring back SSH passwords", e));
}

export const nameOf = (host: string, all: SshHost[] = useStore.getState().settings.sshHosts ?? []) => all.find((h) => h.host === host)?.name || host;

/** Adds a computer to the list, or gives it another name. */
export function keepHost(host: string, name?: string) {
  const all = useStore.getState().settings.sshHosts ?? [];
  const known = all.find((h) => h.host === host);
  const next = { host, name: name?.trim() ?? known?.name ?? "" };
  setSettings({ sshHosts: known ? all.map((h) => (h === known ? next : h)) : [...all, next] });
}

/** Takes a computer off the list. Folders and chats on it stay. */
export async function dropHost(host: string) {
  const { settings, draft, projects } = useStore.getState();
  const { [host]: _, ...sshKeys } = settings.sshKeys;
  setSettings({ sshHosts: (settings.sshHosts ?? []).filter((h) => h.host !== host), sshKeys });
  if (placeOf(projects.find((p) => p.id === draft.projectId)?.path ?? "")?.host === host) setDraft({ projectId: null });
  await Promise.all([native.sshUseKey(host, null), native.sshForget(host)]);
}

/** Takes "me@box", "me@box:2222" and "ssh -p 2222 -i key me@box" apart. Nothing if it has parts this can't use. */
export function readAddress(text: string): { host: string; port?: string; key?: string } | undefined {
  const words = [...text.trim().matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
  if (words[0] === "ssh") words.shift();
  let port: string | undefined, key: string | undefined, host: string | undefined, user: string | undefined;
  while (words.length) {
    const word = words.shift()!;
    const [, flag, joined] = /^-([pil])(.*)$/.exec(word) ?? [];
    if (!flag) {
      if (host || word.startsWith("-")) return;
      host = word;
      continue;
    }
    const value = joined || words.shift();
    if (!value) return;
    if (flag === "p") port = value;
    else if (flag === "i") key = value;
    else user = value;
  }
  if (!host) return;
  const [, name, at] = /^(.*?)(?::(\d+))?$/.exec(host)!;
  return { host: user && !name.includes("@") ? `${user}@${name}` : name, port: port ?? at, key };
}

/** Connects with a key, or with whatever ssh would use for an empty one. It's only remembered if it works. ssh may have a question first. */
export async function connectWith(host: string, key: string) {
  await native.sshUseKey(host, key || null);
  try {
    // What's being asked already may be using the key from before.
    asking.delete(host);
    const about = await ask(host);
    if (about.asks) return await native.sshUseKey(host, keyOf(host)), about;
    const { [host]: _, ...others } = useStore.getState().settings.sshKeys;
    setSettings({ sshKeys: key ? { ...others, [host]: key } : others });
    return about;
  } catch (e) {
    await native.sshUseKey(host, keyOf(host));
    throw e;
  }
}

/** Finds out which agents a computer has. */
export async function checkHost(host: string) {
  await native.sshUseKey(host, keyOf(host));
  const about = await ask(host);
  if (about.asks) throw new Error(about.asks.kind === "trust" ? `This PC hasn't connected to ${nameOf(host)} before.` : `${nameOf(host)} needs you to sign in.`);
  return about;
}

function ask(host: string) {
  const now = asking.get(host) ?? native.sshCheck(host, [...new Set(useStore.getState().agents.map((a) => a.command))])
    .then((about) => (about.asks || useStore.setState((s) => ({ hosts: { ...s.hosts, [host]: about } })), about))
    .finally(() => asking.get(host) === now && asking.delete(host));
  asking.set(host, now);
  return now;
}

/** A folder on another computer, as one to work in. */
export function placeAt(host: string, folder: string): Project {
  const path = onHost(host, folder.length > 1 ? folder.replace(/\/+$/, "") : folder);
  const { projects } = useStore.getState();
  const project = projects.find((p) => p.path === path) ?? { id: uid(), name: folder.split("/").filter(Boolean).pop() ?? host, path };
  if (!projects.includes(project)) useStore.setState({ projects: [project, ...projects] });
  return project;
}

/** Commands of the project's own, and ones you type. Over there they need the shell of that computer. */
export const shellFor = async (cwd: string, script: string): Promise<[string, string[]]> => (placeOf(cwd) ? ["sh", ["-c", script]] : native.shellCommand(script));
export const checkFor = async (cwd: string, script: string): Promise<[string, string[], Record<string, string>]> =>
  placeOf(cwd) ? ["sh", ["-c", script.split("\n").map((l) => l.trim()).filter(Boolean).join(" && ")], { CI: "1" }] : native.checkCommand(script);
