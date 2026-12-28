/** Agents set up for one kind of job, picked with one click. */
import { chosen } from "./auto";
import { setDraft, setSettings, patchThread, useStore } from "./store";
import type { Agent, Profile, Thread } from "./types";

/** The profile a chat works by, unless another agent has taken over since. */
export const profileOf = (thread: Pick<Thread, "profileId">, agent: Agent | undefined) => useStore.getState().settings.profiles.find((p) => p.id === thread.profileId && p.agentId === agent?.id);

/** What goes in front of a message for agents that can't be given instructions any other way: with their first message, and again when the instructions changed. */
export function briefing(thread: Thread, agent: Agent | undefined) {
  if (!agent || agent.driver === "claude") return "";
  const words = profileOf(thread, agent)?.instructions.trim() ?? "";
  // One without a session only knows what it's told each time.
  const told = thread.sessions[agent.id] ? (thread.briefed?.[agent.id] ?? "") : "";
  if (words === told) return "";
  patchThread(thread.id, (t) => ({ briefed: { ...t.briefed, [agent.id]: words } }));
  return words ? `How I want you to work in this chat:\n\n${words}\n\n---\n\n` : "The instructions I gave you on how to work in this chat no longer apply.\n\n---\n\n";
}

/** Uses a profile for the next new chat. */
export const pickProfile = (p: Profile) =>
  setDraft({ profileId: p.id, agentIds: [p.agentId], team: false, models: { ...useStore.getState().draft.models, [p.agentId]: p.model }, efforts: { ...useStore.getState().draft.efforts, [p.agentId]: p.effort } });

/** Uses it for a chat from here on. */
export const useProfileIn = (threadId: string, p: Profile) => patchThread(threadId, () => ({ profileId: p.id, agentId: p.agentId, ...chosen(p.model), effort: p.effort, team: false }));

export function saveProfile(p: Profile) {
  const { profiles } = useStore.getState().settings;
  setSettings({ profiles: profiles.some((x) => x.id === p.id) ? profiles.map((x) => (x.id === p.id ? p : x)) : [...profiles, p] });
}

export function removeProfile(id: string) {
  setSettings({ profiles: useStore.getState().settings.profiles.filter((p) => p.id !== id) });
  if (useStore.getState().draft.profileId === id) setDraft({ profileId: undefined });
}
