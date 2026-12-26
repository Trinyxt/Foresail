import text from "../../CHANGELOG.md?raw";

export interface Release {
  version: string;
  /** Like 2026-12-26. */
  date: string;
  changes: string[];
}

/** Every version and what it brought, newest first. */
export const RELEASES: Release[] = text.split(/^## /m).slice(1).map((part) => {
  const [head, ...lines] = part.split(/\r?\n/);
  const [, version = head, date = ""] = /^(\S+) \((.+)\)/.exec(head) ?? [];
  return { version, date, changes: lines.flatMap((l) => (l.startsWith("- ") ? [l.slice(2)] : [])) };
});
