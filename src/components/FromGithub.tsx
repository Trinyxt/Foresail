import { CircleDashed, GithubLogo, GitPullRequest, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { findIssues, openIssues, whichIn, type Issue, type Which } from "../lib/issues";
import type { Page } from "./MoreMenu";
import { ago, Option } from "./ui";

/** For the menu by the message box. */
export const githubPage = (folders: string[], onPick: (which: Which) => void): Page => ({ icon: GithubLogo, name: "From GitHub", now: "", width: 380, body: (close) => <Issues folders={folders} onPick={(w) => (close(), onPick(w))} /> });

function Issues({ folders, onPick }: { folders: string[]; onPick: (which: Which) => void }) {
  const [found, setFound] = useState<{ repos: string[]; issues: Issue[] }>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    let here = true;
    setFound(undefined);
    setError("");
    openIssues(folders).then((f) => here && setFound(f), (e) => here && setError(e instanceof Error ? e.message : String(e)));
    return () => void (here = false);
  }, [folders.join("\n")]);

  const { repos = [], issues = [] } = found ?? {};
  const exact = whichIn(query, repos);
  const listed = exact && issues.find((i) => i.number === exact.number && i.repo.toLowerCase() === exact.repo.toLowerCase());
  // One that's closed, or somewhere else, isn't in the list.
  const hits = exact ? (listed ? [listed] : []) : findIssues(issues, query);
  const first = hits[0] ?? exact;
  return (
    <>
      <label className="sticky -top-1.5 z-10 -mx-1.5 -mt-1.5 mb-1 flex items-center gap-2 border-b border-line bg-raised px-4 text-soft">
        <MagnifyingGlass size={15} />
        <input
          data-focus
          aria-label="Find an issue or pull request"
          placeholder="Search, or paste a link"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // The menu closes with this one, unless there's text to move through.
            if (e.key === "ArrowLeft" && query) e.stopPropagation();
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (query.trim() && first) onPick(first);
          }}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none select-text"
        />
      </label>
      {hits.slice(0, 60).map((i) => {
        const Icon = i.pull ? GitPullRequest : CircleDashed;
        return (
          <Option key={`${i.repo} ${i.number}`} onSelect={() => onPick(i)} hint={<span className="block truncate pl-6">{`${i.pull ? "Pull request" : "Issue"} #${i.number}${i.by && ` by ${i.by}`}, ${ago(i.at)}${repos.length > 1 ? `, ${i.repo}` : ""}`}</span>}>
            <Icon size={16} className="shrink-0" /><span className="truncate" title={i.title}>{i.title}</span>
          </Option>
        );
      })}
      {exact && !listed && <Option onSelect={() => onPick(exact)} hint={<span className="block pl-6">{exact.repo}</span>}><GithubLogo size={16} className="shrink-0" />Get #{exact.number}</Option>}
      {!hits.length && !exact && (
        <p role="status" className="px-2.5 py-2 text-sm leading-snug text-soft">
          {error || (!found ? "Looking" : !repos.length ? "This folder isn't on GitHub. You can still paste a link to an issue or pull request." : query.trim() ? `Nothing open matches "${query.trim()}".` : "There are no open issues or pull requests.")}
        </p>
      )}
    </>
  );
}
