/** Other computers that chats can work on. */
import { native } from "./native";
import { onHost, placeOf } from "./places";
import { setDraft, uid, useStore } from "./store";
import type { Project } from "./types";

const asking = new Map<string, Promise<{ home: string }>>();

/** Connects to a computer and finds out which agents it has. */
export function checkHost(host: string) {
  const now = asking.get(host) ?? native.sshCheck(host, [...new Set(useStore.getState().agents.map((a) => a.command))])
    .then((about) => (useStore.setState((s) => ({ hosts: { ...s.hosts, [host]: about } })), about))
    .finally(() => asking.delete(host));
  asking.set(host, now);
  return now;
}

/** Whether it only needs the person to say it's the right computer. The words are from ssh.rs. */
export const needsTrust = (error: string) => /^This PC hasn't connected to /.test(error);

export function addPlace(host: string, folder: string): Project {
  const path = onHost(host, folder.length > 1 ? folder.replace(/\/+$/, "") : folder);
  const { projects } = useStore.getState();
  const project = projects.find((p) => p.path === path) ?? { id: uid(), name: folder.split("/").filter(Boolean).pop() ?? host, path };
  if (!projects.includes(project)) useStore.setState({ projects: [project, ...projects] });
  setDraft({ projectId: project.id });
  return project;
}

/** Commands of the project's own, and ones you type. Over there they need the shell of that computer. */
export const shellFor = async (cwd: string, script: string): Promise<[string, string[]]> => (placeOf(cwd) ? ["sh", ["-c", script]] : native.shellCommand(script));
export const checkFor = async (cwd: string, script: string): Promise<[string, string[], Record<string, string>]> =>
  placeOf(cwd) ? ["sh", ["-c", script.split("\n").map((l) => l.trim()).filter(Boolean).join(" && ")], { CI: "1" }] : native.checkCommand(script);
