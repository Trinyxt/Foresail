/** Small things the phone page needs as well, so nothing here may bring the rest of the app along. */

const NAMES: Record<string, string> = { none: "Off", xhigh: "Extra high" };
export const effortName = (effort: string) => NAMES[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1);

export interface Line {
  /** "+", "-" or " ". */
  sign: string;
  text: string;
  /** Where it is in the file now. A removed line has the number it had before. */
  number: number;
}
/** A diff's lines with their numbers. `null` is a gap between two parts. */
export function linesOf(patch: string): (Line | null)[] {
  const at = patch.search(/^@@/m);
  if (at < 0) return [];
  let was = 0;
  let now = 0;
  return patch.slice(at).replace(/\n$/, "").split("\n").flatMap((l): (Line | null)[] => {
    const start = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
    if (start) {
      [was, now] = [+start[1], +start[2]];
      return [null];
    }
    // Says that the file doesn't end with an empty line.
    if (l[0] === "\\") return [];
    const sign = l[0] === "+" || l[0] === "-" ? l[0] : " ";
    const line = { sign, text: l.slice(1), number: sign === "-" ? was : now };
    if (sign !== "+") was++;
    if (sign !== "-") now++;
    return [line];
  });
}
