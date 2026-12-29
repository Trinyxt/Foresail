/** Keys an agent can use without them ever being typed into a chat. Windows keeps what they are, and only their names are here. */
import { native } from "./native";
import { isRemote } from "./places";
import { partsOf } from "./spaces";
import { patchProject, patchThread, setSettings, useStore } from "./store";
import { TAKEN } from "./tools";
import type { Agent, Thread } from "./types";

const placeFor = (projectId: string) => (projectId ? `keys-${projectId}` : "keys");

/** The names of the ones for a project, or without one, for every chat. */
export function keysIn(projectId: string) {
  const { settings, projects } = useStore.getState();
  return (projectId ? projects.find((p) => p.id === projectId)?.keys : settings.keys) ?? [];
}

/** The ones a chat's agents get. A project's own goes before one for every chat, and a workspace's before those of its projects. They don't leave this PC. */
export function keysFor(thread: Pick<Thread, "projectId" | "cwd" | "parts">) {
  if (isRemote(thread.cwd)) return [];
  const from = ["", ...partsOf(thread).flatMap((p) => p.project?.id ?? []).reverse(), ...(thread.projectId ? [thread.projectId] : [])];
  const places = from.filter((id, i) => from.lastIndexOf(id) === i);
  return places.flatMap((id, i) => keysIn(id).filter((k) => !places.slice(i + 1).some((later) => keysIn(later).includes(k))).map((name) => ({ id: placeFor(id), name, as: name })));
}

const words = (names: string[]) => `The user gave you these keys, as environment variables: ${names.join(", ")}. Commands and code you run can use them by name. Never print them, look at what they are, or write them into files, messages or commits.`;

/** For agents that are told every time they start. */
export const keysNote = (thread: Thread) => {
  const names = keysFor(thread).map((k) => k.name);
  return names.length ? words(names) : "";
};

/** For agents that remember: with their first message, and again when the keys have changed. */
export function keysNews(thread: Thread, agent: Agent, remembers: boolean) {
  const names = keysFor(thread).map((k) => k.name);
  const now = names.join(" ");
  if (now === (remembers ? (thread.toldKeys?.[agent.id] ?? "") : "")) return "";
  patchThread(thread.id, (t) => ({ toldKeys: { ...t.toldKeys, [agent.id]: now } }));
  return names.length ? words(names) : "The keys you had as environment variables are gone.";
}

export function problemWithKey(name: string, value: string) {
  if (!/^[A-Za-z_]\w{0,79}$/.test(name)) return "Use only letters, numbers and underscores in the name, and don't start with a number.";
  if (TAKEN.test(name)) return `${name} is a name agents use themselves, so pick another one.`;
  if (value.trim().length < 6) return "That's too short to be a key.";
}

const keep = (projectId: string, keys: string[]) => (projectId ? patchProject(projectId, { keys }) : setSettings({ keys }));

/** Adds one, or changes what it is. */
export async function saveKey(projectId: string, name: string, value: string) {
  await native.saveToolSecrets(placeFor(projectId), { [name]: value });
  keep(projectId, [...new Set([...keysIn(projectId), name])]);
}

export async function removeKey(projectId: string, name: string) {
  await native.removeToolSecrets(placeFor(projectId), [name]);
  keep(projectId, keysIn(projectId).filter((k) => k !== name));
}
