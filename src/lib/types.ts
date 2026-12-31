export type Driver = "claude" | "codex" | "text";

/** A service used with the person's own API key. The key itself is never here. */
export interface Server {
  url: string;
  /** Whose requests it understands. Decides whether Claude Code or Codex does the work. */
  kind: "anthropic" | "openai";
  /** Where it lists the effort levels each model takes, when that was filled in. */
  efforts?: string;
}

export interface Agent {
  id: string;
  name: string;
  color: string;
  /** How to talk to it: Claude Code's or Codex's event stream, or plain text. */
  driver: Driver;
  command: string;
  /** Use this service instead of the command's own sign-in. */
  server?: Server;
  /** For a server: the model to use when none is picked. */
  defaultModel?: string;
  /** For plain-text agents. `{prompt}` is replaced by the message; without it the message goes to standard input. */
  args: string[];
  /** Added by hand, on top of what the agent reports itself. */
  models: string[];
}

export interface Model {
  /** Who makes it, when one agent offers models from several. */
  group?: string;
  /** How many tokens a conversation can hold. */
  room?: number;
  /** What the agent calls it. Empty means its own default. */
  id: string;
  name: string;
  hint?: string;
  older?: boolean;
  /** Whether it can look at pictures, when that's known. */
  sees?: boolean;
  /** Effort levels it allows, lowest first. */
  efforts?: string[];
}

export interface Command {
  name: string;
  hint?: string;
  /** What can follow it, like "[name]". */
  args?: string;
}

/** Something Claude is connected to, by the name it was set up with. */
export interface Tool {
  name: string;
  status?: "connected" | "failed" | "needs-auth" | "pending" | "disabled";
  /** Set up on this computer, for every project. */
  own?: boolean;
}

/** A tool that every agent can use. A program on this computer, or a service on the web. */
export interface SharedTool {
  id: string;
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  /** The names of its keys, or of the headers that hold them. What they are is never here. */
  secrets: string[];
}

/** An agent set up for one kind of job. */
export interface Profile {
  id: string;
  name: string;
  agentId: string;
  model: string;
  effort: string;
  instructions: string;
}

export interface Skill {
  /** Whose folders it's in. `agents` is the one several agents share. */
  from: ("claude" | "codex" | "agents")[];
  /** Its SKILL.md. */
  path: string;
  folder: string;
  name: string;
  hint: string;
}

export interface Attachment {
  name: string;
  path: string;
  /** The image type, for pictures. `path` is then the app's own copy. */
  image?: string;
  /** Where a picture came from, when it was on disk already. */
  source?: string;
  /** Where it is on the other computer the chat works on. */
  there?: string;
}

export interface Message {
  text: string;
  /** What the chat shows instead, when the text has instructions only the agent needs. */
  display?: string;
  /** Asks again by itself until the agent says this is done. `most` is how many rounds, 0 for no limit. */
  /** `cap` is how many tokens it may use, and `spent` how many went on the rounds before this one. */
  goal?: { task: string; round: number; most: number; cap?: number; spent?: number };
  files?: Attachment[];
  /** The message this carries on with, after a usage limit. */
  resumes?: Message;
  /** Which chat's agent wrote this, when it wasn't you. */
  from?: Sender;
  /** You sent it over from the side chat. */
  aside?: boolean;
  /** Asks to fix what GitHub's checks found. */
  fixes?: boolean;
  /** More from other chats that came in while the agent was busy, read together with this one. */
  along?: Message[];
}

export interface Sender {
  id: string;
  title: string;
  /** What a subchat had to say when it was done. Nobody waits for an answer to it. */
  report?: boolean;
  /** How many messages between chats led up to this one, since you last said something. */
  hops: number;
}

export interface Catalog {
  /** The effort levels a server lists, by model. */
  efforts?: Record<string, string[]>;
  models: Model[];
  commands?: Command[];
  plan?: string;
}

export interface Tokens {
  fresh: number;
  /** Read again from an earlier request, which costs far less. */
  reused: number;
  written: number;
}

/** How many tokens an agent reads again for each message in a chat, and how many fit. */
export interface Filled {
  size: number;
  room?: number | null;
}

/** One of an account's usage limits: the short one lasts hours, the other a week. */
export interface Limit {
  span: "short" | "week";
  /** Which models it covers, when an account has separate limits for some. */
  group?: string;
  /** Percent. */
  used: number;
  resetsAt?: number;
}

/** Resets of its limits an account has saved up, to use whenever it likes. */
export interface SavedReset {
  left: number;
  /** When they're lost if they haven't been used. */
  expiresAt?: number;
}

export type TeamRole = "plan" | "code" | "check";
export type Team = Record<TeamRole, { agentId?: string; model: string; effort: string }> & {
  /** How many times problems go back to the coder. */
  fixes: number;
};

export type Mode = "ask" | "edits" | "auto" | "full";

export interface Project {
  id: string;
  name: string;
  path: string;
  /** How Claude should act here, on top of what applies everywhere. */
  instructions?: string;
  /** The command that checks the project, run after an agent changed files. */
  checks?: string;
  /** What agents found out about it, one to a line. */
  notes?: string;
  /** The names of the keys its agents can use. What they are is never here. */
  keys?: string[];
  /** The command that gets a separate copy ready, and the files git leaves out that it needs. */
  setup?: string;
  copies?: string[];
  /** Makes it a workspace: the projects a chat in it works in, by id. Agents start in the first, and `path` is that one's. */
  folders?: string[];
}

export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

/** What each agent remembered at one point in a thread, so the thread can go back there. */
export interface Memory {
  sessions: Record<string, string>;
  /** The last reply in each session. */
  at?: Record<string, string>;
}

/** The files as they were before and after something changed them. */
export interface Save {
  root: string;
  before: string;
  /** Missing when the app closed first. */
  after?: string | null;
}

export type Item =
  | { id: string; kind: "user"; text: string; /** What the agent was sent, when that isn't what's shown. */ sent?: string; goal?: Message["goal"]; files?: Attachment[]; /** Sent while the agent was working, as part of the same turn. */ steer?: boolean; /** Another chat's agent wrote it. */ from?: Sender; /** It came from the side chat. */ aside?: boolean; before?: Memory; /** One, and those of any messages it replaced. */ saves?: Save[] }
  /** A side question and its answer. Not part of the conversation. */
  | { id: string; kind: "aside"; question: string; answer?: string; /** What went to the main chat from it. */ sent?: string; state: "running" | "done" | "failed" }
  | { id: string; kind: "shell"; command: string; output: string; state: "running" | "done" | "failed" | "stopped"; /** The project's checks, run by the app after an agent changed files. */ check?: boolean; /** Gets a separate copy of the project ready. */ setup?: boolean; /** Which folder it ran in, when that isn't the one the chat is in. */ where?: string; seconds?: number; /** Who was asked to fix what failed. */ sentTo?: string }
  | { id: string; kind: "text"; text: string; agentId: string; live?: boolean; /** Agents without a session of their own carry on from this, instead of from what came before it. */ summary?: boolean; /** Kept as notes about the project. */ noted?: string[] }
  | { id: string; kind: "thinking"; text: string; live?: boolean }
  /** It kept failing in the same way. `told` is whether the app has said so to the agent. */
  | { id: string; kind: "stuck"; what: string; times: number; told: boolean }
  | { id: string; kind: "tool"; label: string; detail: string; output?: string; state: "running" | "done" | "failed"; startedAt?: number; /** The page an agent looked at. */ picture?: Attachment }
  /** A subagent, with what it did. `task` is the short name of its work and `type` the kind of agent it is. */
  | { id: string; kind: "helper"; task: string; type?: string; prompt?: string; steps: Item[]; state: "running" | "done" | "failed" | "stopped"; startedAt: number; seconds?: number; /** The agent carries on while it works. */ background?: boolean; /** What Claude calls it, for stopping it. */ taskId?: string; /** What it reported, if that isn't among its steps. */ reply?: string }
  /** `helper` is the task of the subagent that wants to know. */
  | { id: string; kind: "ask"; helper?: string; tool: string; label: string; detail: string; input: unknown; state: "open" | "allowed" | "denied" | "expired" }
  | { id: string; kind: "question"; input: { questions: Question[] }; state: "open" | "answered" | "expired"; answers?: Record<string, string> }
  | { id: string; kind: "error"; text: string }
  /** Files put back to how they were, or a redo of that. */
  | { id: string; kind: "undo"; redo: boolean; files: string[]; failed?: string[]; saves: Save[]; reversed?: boolean; /** In the project, not in the copy this chat works in. */ apart?: boolean }
  /** This chat's version was brought into the project. */
  | { id: string; kind: "kept"; project: string; files: string[]; saves: Save[]; reversed?: boolean }
  /** What another model said about the changes. `sent` is whether the chat's agent was asked to deal with it. */
  | { id: string; kind: "review"; agentId: string; model: string; state: "running" | "done" | "failed" | "stopped"; text: string; verdict?: "pass" | "problems" | "unclear"; startedAt: number; seconds?: number; tokens?: Tokens; sent?: boolean }
  /** Where one of the team takes over. */
  | { id: string; kind: "step"; role: TeamRole; agentId?: string; model: string; fixing?: boolean; answered?: boolean; state: "running" | "done" | "stopped"; verdict?: "pass" | "problems" | "unclear"; /** What the checker changed, though it was asked not to. */ changed?: string[]; saves?: Save[] }
  | { id: string; kind: "end"; seconds: number; stopped?: boolean; /** What kept going wrong when it was stopped. */ failing?: string; /** Its token limit stopped it. */ capped?: boolean; tokens?: Tokens };

/** A pull request a chat opened, and how GitHub's checks on its last commit went. */
export interface PullRequest {
  url: string;
  number: number;
  sha: string;
  /** When this commit was first seen. */
  since: number;
  state: "running" | "passed" | "failed" | "none" | "closed";
  failed: { name: string; link: string }[];
  going: number;
  /** How often the agent was asked to fix them by itself, since you last said something. */
  tries: number;
  /** The commit whose failures the agent knows about. */
  told?: string;
  /** What it was when its line above the message box was put away. */
  hidden?: PullRequest["state"];
}

/** A folder of threads in the sidebar. */
export interface Folder {
  id: string;
  name: string;
  closed?: boolean;
  /** Made for this project. Its new chats go here, and it hides while it's empty, unless it's a workspace's. */
  projectId?: string;
  /** The workspace folder this folder lives inside. */
  parentId?: string;
}

export interface Thread {
  id: string;
  title: string;
  /** False while the title is only the start of the first message. */
  titled?: boolean;
  /** Empty for a chat without a folder. */
  projectId: string;
  cwd: string;
  branch?: string;
  /** Where it works for each project of a workspace, when those are copies made for it. `cwd` is the first. */
  parts?: { projectId: string; path: string; branch?: string }[];
  agentId: string;
  model: string;
  /** The model was picked for it, by how hard the work looked. While it's empty, that's still to come. */
  auto?: boolean;
  work?: "easy" | "medium" | "hard";
  /** Missing or empty means the model's own default. */
  effort?: string;
  mode: Mode;
  plan: boolean;
  /** Three models share each task: one plans, one codes, one checks. */
  team?: boolean;
  /** Each agent's own session id, so it can pick the conversation back up. */
  sessions: Record<string, string>;
  at?: Memory["at"];
  /** Sessions to pick up from an earlier reply, after a message was edited. */
  rewind?: Record<string, string>;
  /** Tokens used so far, by agent. */
  used?: Record<string, Tokens>;
  /** Codex reports a running total per session. This is how much of it has been counted. */
  counted?: Record<string, Tokens>;
  /** How full the conversation is, by agent. */
  filled?: Record<string, Filled>;
  /** How big it was when the offer to shrink it was turned down. */
  longIsFine?: number;
  items: Item[];
  status: "idle" | "working" | "waiting" | "failed";
  unread: boolean;
  settled: boolean;
  /** Threads with the same group open next to each other. */
  group?: string;
  /** The chat in another app it was copied from. */
  importedFrom?: string;
  /** The sidebar folder it's in. */
  folder?: string;
  /** The chat it was started from. It sits under that one in the sidebar. */
  parentId?: string;
  /** Its subchats are tucked away. */
  folded?: boolean;
  /** Chats that get to hear how the current work went, once it's done. */
  owes?: string[];
  /** Its boss hears from it straight away, because another part waits for this one. */
  first?: boolean;
  /** Replies from its subchats that wait for the others to be done, so a boss reads them all in one go. */
  held?: Message[];
  /** Kept at the top of the open threads. */
  pinned?: boolean;
  /** Its own window stays above everything else. Kept for the next time it's opened. */
  onTop?: boolean;
  queue: Message[];
  /** Stopped at a usage limit, and carries on by itself at this time. `agentId` is whose limit it was. */
  limited?: { until: number; agentId: string; message: Message };
  /** The profile it works by. */
  profileId?: string;
  /** Which instructions each agent has been told, for those that only hear them in a message. */
  briefed?: Record<string, string>;
  /** Which keys each agent was told it has, for those that only hear it in a message. */
  toldKeys?: Record<string, string>;
  /** The same for the other folders of its workspace. */
  toldFolders?: Record<string, string>;
  /** How many tokens it may use before it stops to ask. */
  budget?: number;
  /** Hands work out to chats of its own, checks it and puts it together. */
  boss?: boolean;
  /** How many tokens it and its chats may use together, when that was changed for this one. Zero is as many as it takes. */
  bossCap?: number;
  /** Stopped because it used as many tokens as it may. `begun` is whether the agent had started on the message. */
  capped?: { goal?: boolean; /** The limit it shares with its boss. */ boss?: boolean; most: number; used: number; begun: boolean; agentId: string; message: Message };
  pr?: PullRequest;
  /** Where it worked before it moved. The agent is told, since files it knew may not be here. */
  movedFrom?: string;
  /** Works in a separate copy that still has to be made ready. */
  unready?: boolean;
  updatedAt: number;
  startedAt?: number;
}

/** A thread without its conversation, which is all most of the app looks at. */
export type Head = Omit<Thread, "items">;

export const MODES: { id: Mode; name: string; hint: string }[] = [
  { id: "ask", name: "Ask first", hint: "Checks with you before commands and edits" },
  { id: "edits", name: "Allow edits", hint: "Edits files freely, asks about commands" },
  { id: "auto", name: "Auto", hint: "The agent decides what's risky enough to ask" },
  { id: "full", name: "Full access", hint: "Never asks" },
];

export const WIRE_COLORS = ["#f0561d", "#1f5eff", "#0a9c5b", "#8a4dff", "#e3a500", "#e63e8c", "#0aa5b5", "#8b5e3c"];
