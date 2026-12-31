/** Between a folder and where it's kept online: putting it on GitHub, pushing, pulling, and getting a copy of a repository. */
import { ghJson, ghSays } from "./issues";
import { native } from "./native";
import { isRemote } from "./places";
import { endThrough, runThrough } from "./runner";

type Json = any;

const MINUTE = 60_000;
/** Nobody can answer a question git asks here, and its messages are read in English. */
const QUIET = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C" };
/** Lets git use the account that gh is signed in to, for this one command. */
const WITH_GH = ["-c", "credential.https://github.com.helper=", "-c", "credential.https://github.com.helper=!gh auth git-credential"];
const REFUSED = /could not read (Username|Password)|Authentication failed|prompts disabled|Permission to \S+ denied|returned error: 40[13]|Repository not found|repository '[^']*' not found|Permission denied \(/i;

const run = (cwd: string, args: string[], limit: number, id?: string) => runThrough({ command: "git", args: ["-c", "core.quotepath=false", ...args], cwd, input: null, env: QUIET }, limit, { run: id, whole: true });

/** What git printed. */
async function git(cwd: string, args: string[], limit = MINUTE, id?: string) {
  const { said, error } = await run(cwd, args, limit, id);
  if (error) throw new Error(inWords(error));
  return said;
}
const ask = (cwd: string, args: string[]) => run(cwd, args, MINUTE).then((r) => (r.error ? "" : r.said.trim()));

/** The same, for what needs an account. The person's own sign-in comes first, then the one gh has. */
async function signedIn(cwd: string, args: string[], limit: number, id?: string) {
  let { said, error } = await run(cwd, args, limit, id);
  if (error && REFUSED.test(error) && !isRemote(cwd)) ({ said, error } = await run(cwd, [...WITH_GH, ...args], limit, id));
  if (error) throw new Error(inWords(error));
  return said;
}

/** What went wrong, for people. */
export function inWords(error: string) {
  if (/isn't installed/.test(error)) return "This needs Git. Install it from git-scm.com.";
  if (/GH007/.test(error)) return "GitHub blocked this, because the commits have an email address in them that you keep private there.";
  if (/GH001|exceeds GitHub's file size limit/.test(error)) return "GitHub doesn't take files over 100 MB, and there's one in these commits.";
  if (/GH013|push protection|protected branch/i.test(error)) return "GitHub's rules for this repository don't allow this push. It may be a protected branch, or there may be a key in the commits.";
  if (/\(fetch first\)|non-fast-forward/.test(error)) return "There are commits online that you don't have yet. Pull first.";
  if (REFUSED.test(error)) return "You can't get to that repository with the account you're signed in to. For GitHub, run gh auth login in a terminal. For other places, use git there once to sign in.";
  if (/tell me who you are|unable to auto-detect email/i.test(error)) return "Git doesn't know your name yet. Set it with git config --global user.name and user.email in a terminal.";
  if (/would be overwritten/.test(error)) return "This would write over changes you haven't committed. Commit them first.";
  if (/Could not resolve host|unable to access|Connection (timed out|refused)/i.test(error)) return "Couldn't get through. Check your internet connection.";
  const lines = error.trim().split("\n").filter((l) => !/^(hint:|To |From )/.test(l));
  return (lines.find((l) => /^(fatal|error|remote):/.test(l)) ?? lines[0] ?? "Git couldn't do that.").replace(/^(fatal|error|remote):\s*/, "").slice(0, 240);
}

export interface Standing {
  /** Nothing when it isn't on one. */
  branch: string;
  commits: boolean;
  /** Where a push goes. Without one, it isn't kept anywhere online. */
  remote?: string;
  /** The branch there that a pull takes from, such as origin/main. */
  upstream?: string;
  /** Which of the remotes that's in. */
  from?: string;
  /** Whether this branch is there under its own name. */
  published: boolean;
  ahead: number;
  behind: number;
}

/** What `git status --porcelain=v2 --branch` says about the branch. */
export function readStatus(said: string) {
  const at = (key: string) => new RegExp(`^# branch\\.${key} (.*)$`, "m").exec(said)?.[1].trim();
  const [, ahead, behind] = /\+(\d+) -(\d+)/.exec(at("ab") ?? "") ?? [];
  const head = at("head") ?? "";
  // An upstream that was deleted has no counts.
  return { branch: head === "(detached)" ? "" : head, commits: at("oid") !== "(initial)", upstream: ahead === undefined ? undefined : at("upstream"), ahead: +(ahead ?? 0), behind: +(behind ?? 0) };
}

/** How a folder stands against what's online. Nothing when it doesn't use Git. */
export async function standingOf(cwd: string): Promise<Standing | null> {
  const [status, named] = await Promise.all([run(cwd, ["status", "--porcelain=v2", "--branch", "--untracked-files=no"], MINUTE), ask(cwd, ["remote"])]);
  if (status.error) {
    if (/not a git repository/i.test(status.error)) return null;
    throw new Error(inWords(status.error));
  }
  const now = readStatus(status.said);
  const remotes = named.split("\n").map((r) => r.trim()).filter(Boolean);
  const from = remotes.filter((r) => now.upstream?.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
  // A branch made from origin/main follows main, but its own commits don't belong there.
  const published = !!from && now.upstream === `${from}/${now.branch}`;
  const remote = (published ? from : undefined) ?? (remotes.includes("origin") ? "origin" : (from ?? remotes[0]));
  const ahead = published || !remote || !now.commits ? now.ahead : +(await ask(cwd, ["rev-list", "--count", "HEAD", "--not", "--remotes"])) || 0;
  return { ...now, remote, from, published, ahead };
}

const fetched = new Map<string, number>();
/** Finds out what's new online. Quietly, and not too often. */
export async function lookOnline(cwd: string, now = false) {
  if (!now && Date.now() - (fetched.get(cwd) ?? 0) < 5 * MINUTE) return;
  fetched.set(cwd, Date.now());
  const from = (await standingOf(cwd))?.from;
  if (from) await signedIn(cwd, ["fetch", "--quiet", from], 2 * MINUTE);
}

/** Puts the branch's commits online. Never writes over what's there. */
export async function push(cwd: string) {
  const s = await standingOf(cwd);
  if (!s?.branch) throw new Error("Git isn't on a branch here, so there's nothing to push.");
  if (!s.commits) throw new Error("There's nothing to push yet. Commit something first.");
  if (!s.remote) throw new Error("This folder isn't kept anywhere online yet.");
  const own = (await ask(cwd, ["config", "--get", `branch.${s.branch}.pushRemote`])) || (await ask(cwd, ["config", "--get", "remote.pushDefault"]));
  const to = own || s.remote;
  await signedIn(cwd, ["push", ...(s.published || (own && s.upstream) ? [] : ["-u"]), to, `refs/heads/${s.branch}:refs/heads/${s.branch}`], 15 * MINUTE);
}

/** Gets what's new. Says "clash" when both sides changed the same lines, with everything left as it was. */
export async function pull(cwd: string): Promise<"done" | "clash"> {
  if (await ask(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])) throw new Error("There's a merge here that isn't finished. Finish that first.");
  await lookOnline(cwd, true);
  const s = await standingOf(cwd);
  if (!s?.upstream) throw new Error("This branch isn't online yet, so there's nothing to pull.");
  if (!s.behind) return "done";
  if (!s.ahead) return git(cwd, ["merge", "--ff-only", "--quiet", "@{upstream}"], 5 * MINUTE).then(() => "done");
  // Calling a merge off is only sure to put everything back when nothing else was going on.
  if ((await git(cwd, ["status", "--porcelain", "--untracked-files=no"])).trim()) throw new Error("You and someone else both made commits, so these have to be put together. Commit your changes first.");
  try {
    await git(cwd, ["merge", "--no-edit", "--quiet", "@{upstream}"], 5 * MINUTE);
    return "done";
  } catch (e) {
    if (!(await ask(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]))) throw e;
    await git(cwd, ["merge", "--abort"]);
    return "clash";
  }
}
export const CLASH = "Get the latest commits from the branch this one follows online, and merge them into it. Some of the same lines changed on both sides. Keep what both sides meant to do, and ask me if you can't tell. Run the project's checks if it has any, then commit the merge. Don't push.";

// Putting a folder on GitHub.

export interface Owners { me: string; id: number; groups: string[] }
export async function owners(): Promise<Owners> {
  const [me, groups] = await Promise.all([ghJson(["api", "user"]), ghJson(["api", "user/orgs?per_page=100"]).catch(() => [])]);
  return { me: String(me.login), id: +me.id, groups: groups.map((g: Json) => String(g.login)) };
}

/** A name GitHub takes. */
export const repoName = (name: string) => name.trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").replace(/\.git$/i, "").slice(0, 100);

const SECRET = /(^|\/)(\.env(\.(?!example|sample|template|dist)[^/]*)?|id_(rsa|ed25519|ecdsa|dsa)|[^/]*\.(pem|key|pfx|p12|jks|keystore)|credentials(\.json)?|service[-_]?account[^/]*\.json|secrets?\.(json|ya?ml|toml)|\.npmrc|\.pypirc|\.netrc)$/i;
/** Files that usually have passwords or keys in them. */
export const secretsIn = (files: string[]) => files.filter((f) => SECRET.test(f));

/** What tools download or make for themselves. Nobody wants those in a repository. */
const HEAVY = ["node_modules", ".venv", "venv", "__pycache__"];
/** The line for .gitignore that leaves out just this file. */
export const ignoring = (path: string) => `/${path.replace(/[\\*?[\]]/g, "\\$&").replace(/ $/, "\\ ")}`;
const linesOf = (text: string) => text.split("\n").map((l) => l.replace(/\r$/, "")).filter(Boolean);

export interface Putting { owner: Owners; to: string; name: string; hidden: boolean; /** What to do about files that look private. */ secrets?: "out" | "in" }
/** Either where it is now, or the files to ask about first. Then nothing has left this PC. */
export type Put = { url: string } | { secrets: string[]; committed: boolean };

export async function putOnGitHub(cwd: string, p: Putting): Promise<Put> {
  if (isRemote(cwd)) throw new Error("This only works for folders on this PC.");
  if (/^([a-z]:)?[\\/]*$/i.test(cwd)) throw new Error("That's a whole drive. Pick a folder on it.");
  let root = (await ask(cwd, ["rev-parse", "--show-toplevel"])).trim();
  if (!root) {
    await git(cwd, ["init", "--quiet", "-b", "main"]);
    root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  }
  let s = await standingOf(root);
  if (!s?.branch) throw new Error("Git isn't on a branch here. Switch to one first.");
  const committed = s.commits;
  if (!committed) {
    const found = await Promise.all(HEAVY.map(async (h) => ((await ask(root, ["ls-files", "--others", "--exclude-standard", "--directory", "--", `:(glob)**/${h}/`])) ? `${h}/` : "")));
    if (found.some(Boolean)) await native.ignore(root, found.filter(Boolean));
  }
  const secrets = secretsIn(linesOf(await git(root, committed ? ["ls-files"] : ["ls-files", "--cached", "--others", "--exclude-standard"], 2 * MINUTE)));
  if (secrets.length && !p.secrets) return { secrets, committed };
  if (!committed) {
    if (secrets.length && p.secrets === "out") {
      await native.ignore(root, secrets.map(ignoring));
      // Someone may have added them already.
      await git(root, ["rm", "--cached", "--quiet", "--force", "--ignore-unmatch", "--", ...secrets.map((f) => `:(literal)${f}`)]);
    }
    if (!(await ask(root, ["config", "user.email"]))) {
      // GitHub's own address for the account, so nobody's real one ends up in public.
      await git(root, ["config", "user.name", p.owner.me]);
      await git(root, ["config", "user.email", `${p.owner.id}+${p.owner.me}@users.noreply.github.com`]);
    }
    await git(root, ["add", "-A"], 10 * MINUTE);
    if (!(await git(root, ["ls-files"])).trim()) throw new Error("There's nothing in this folder to put on GitHub yet.");
    await git(root, ["commit", "--quiet", "-m", "First commit"], 5 * MINUTE);
  }
  let url = "";
  if (!s.remote) {
    const said = await ghSays(["repo", "create", `${p.to}/${p.name}`, p.hidden ? "--private" : "--public", "--source", root, "--remote", "origin"], 2 * MINUTE).catch((e) => {
      throw /already exists/i.test(String(e)) ? new Error(`${p.to} already has a repository called ${p.name}. Pick another name.`) : e;
    });
    url = /https:\/\/\S+/.exec(said)?.[0] ?? `https://github.com/${p.to}/${p.name}`;
  }
  try {
    await push(root);
  } catch (e) {
    throw new Error(url ? `The repository is on GitHub, but the files aren't there yet. ${(e as Error).message} Then press Push.` : (e as Error).message);
  }
  return { url };
}

// Getting a copy of one.

export interface Repo { name: string; about: string; hidden: boolean; at: number }
let mine: { at: number; list: Promise<Repo[]> } | undefined;
/** The ones someone can get to, last used first. */
export function reposOf() {
  if (mine && Date.now() - mine.at < MINUTE) return mine.list;
  const list = ghJson(["api", "user/repos?per_page=100&sort=pushed"]).then((all) => all.map((r: Json): Repo => ({ name: String(r.full_name), about: r.description ?? "", hidden: !!r.private, at: Date.parse(r.pushed_at) || 0 })));
  mine = { at: Date.now(), list };
  list.catch(() => (mine = undefined));
  return list;
}

/** What someone typed or pasted, when that's a repository: "ada/harbour", its page, or an address for git. */
export function repoIn(text: string): { name: string; from: string } | undefined {
  const said = text.trim();
  const [, github] = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(said) ?? /^([\w.-]+\/[\w.-]+)$/.exec(said) ?? [];
  if (github) return { name: github, from: `https://github.com/${github}.git` };
  // Only what goes over the network. Git has other kinds of address, and one of those runs commands.
  if (/^(https?:\/\/|ssh:\/\/)[\w@.:[\]-]+\/\S+$|^[\w.-]+@[\w.-]+:\S+$/i.test(said)) return { name: said.replace(/^\w+:\/\//, ""), from: said };
}
export const folderOf = (from: string) => repoName(from.replace(/[/\\]+$/, "").split(/[/:\\]/).pop() ?? "").replace(/^\.+$/, "") || "project";
const inside = (parent: string, name: string) => `${parent.replace(/[\\/]+$/, "")}${parent.includes("\\") || /^[a-z]:/i.test(parent) ? "\\" : "/"}${name}`;

/** Gets a copy into a new folder in `parent`. `run` is for calling it off. */
export async function cloneInto(parent: string, repo: { name: string; from: string }, listed: boolean, run: string) {
  const path = inside(parent, folderOf(repo.from));
  try {
    // gh knows whether someone uses keys or a sign-in, and where a fork came from.
    if (listed) await ghSays(["repo", "clone", repo.name, path], 60 * MINUTE, run);
    else await signedIn(parent, ["clone", "--quiet", "--", repo.from, path], 60 * MINUTE, run);
  } catch (e) {
    const said = String((e as Error).message ?? e);
    if (/already exists and is not an empty/i.test(said)) throw new Error(`There's already a folder at ${path}. Pick another place.`);
    if (/^Stopped|took too long/.test(said)) throw new Error(`Stopped. If part of it is in ${path}, delete that folder before you try again.`);
    throw e;
  }
  return path;
}
export const stopClone = endThrough;
