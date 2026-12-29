/** Skills, for every agent and not only the one they were set up for. An agent gets a short list of them, and reads one when a job calls for it. */
import type { OwnTool } from "./bridge";
import { native } from "./native";
import { isRemote } from "./places";
import { useStore } from "./store";
import type { Agent, Message, Skill } from "./types";

/** The list is read in every chat, so it has to stay short. */
const MOST = 4000;

const isOpenCode = (a: Agent) => a.driver === "text" && /(^|[\\/])opencode(\.\w+)?$/i.test(a.command);

/** Whether an agent finds a skill by itself, going by the folder it's in. */
export const hasSkill = (agent: Agent, skill: Skill) => skill.from.some((f) => (agent.driver === "claude" ? f === "claude" : agent.driver === "codex" ? f !== "claude" : isOpenCode(agent) && f !== "codex"));

/** The skills an agent only knows about because of the app. */
export function lentTo(agent: Agent | undefined) {
  const { settings, extras } = useStore.getState();
  return !agent || !settings.shareSkills ? [] : extras.skills.filter((s) => !settings.skillsOff.includes(s.folder) && !hasSkill(agent, s));
}

const short = (hint: string, most: number) => {
  const line = hint.replace(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most).replace(/\s+\S*$/, "")}…` : line;
};

/** What an agent is told about them. */
export function skillsNote(agent: Agent, cwd: string) {
  const all = lentTo(agent);
  if (!all.length) return "";
  const away = isRemote(cwd);
  // With many, each says less, so they all still fit.
  const each = Math.max(40, Math.min(140, Math.floor(MOST / all.length) - 24));
  const groups = new Map<string, string[]>();
  let room = MOST;
  for (const s of all) {
    const line = `- ${away ? s.name : s.folder}: ${short(s.hint, each)}`;
    if ((room -= line.length) < 0) break;
    // The folder they're in is said once, and not with every one of them.
    const where = away ? "" : s.path.slice(0, -`${s.folder}/SKILL.md`.length);
    groups.set(where, [...(groups.get(where) ?? []), line]);
  }
  const lists = [...groups].map(([where, lines]) => `${where && `In ${where}<name>${where.includes("\\") ? "\\" : "/"}SKILL.md:\n`}${lines.join("\n")}`);
  return `The user has these skills: instructions for certain kinds of work. When a task clearly fits one, read its SKILL.md first${away ? " with read_skill" : ""}, and follow it. Files it mentions are in the same folder. Otherwise leave them alone.\n${lists.join("\n")}`;
}

/** Has an agent use one straight away. */
export const skillMessage = (skill: Skill, rest: string, cwd: string): Message => ({
  display: `/${skill.name}${rest.trim() && ` ${rest.trim()}`}`,
  text: `Use the user's skill "${skill.name}" for this. Read its instructions first${isRemote(cwd) ? ", with read_skill" : `, in ${skill.path}`}, and follow them. Files they mention are in the same folder.${rest.trim() ? `\n\n${rest.trim()}` : ""}`,
});

/** For projects on another computer, where agents have no way to open files on this one. */
export const READ_SKILL: OwnTool = {
  name: "read_skill",
  hint: "Reads one of the user's skills, or another file in its folder.",
  takes: { name: { type: "string" }, file: { type: "string", description: "SKILL.md if left out." } },
  needs: ["name"],
  reads: true,
  async run({ name, file }, { agent }) {
    const skill = lentTo(agent).find((s) => s.name === name || s.folder === name);
    if (!skill) throw new Error("There's no such skill.");
    return native.readSkill(skill.path, file || "SKILL.md");
  },
};
