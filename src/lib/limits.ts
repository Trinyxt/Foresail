/** Agents that stopped at a usage limit, and when they can carry on. */
import type { Limit, Message, Thread } from "./types";

const HIT = /hit your (?:[\w-]+ ){0,3}limit|reached your .{0,40}limit|usage limit reached|quota (?:reached|exceeded|exhausted)/i;
/** These don't come back by waiting a while. */
const MONEY = /(?:spend|spending|fast) limit|out of (?:usage |extra )*(?:credits|usage)/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MINUTE = 60_000;
const DAY = 86_400_000;

/** The time in something like "try again at 3:04 PM", "resets Jan 5 at 3pm" or "Resets in 31h0m14s". */
export function timeIn(text: string, now = Date.now()) {
  const stamp = /\|(\d{10})(\d{3})?\b/.exec(text);
  if (stamp) return Number(stamp[1]) * 1000;
  const left = /(?:resets?|try again) in ((?:\d+ ?(?:days?|hours?|minutes?|mins?|seconds?|secs?|[dhms]),? ?)+)/i.exec(text)?.[1];
  if (left) return [...left.matchAll(/(\d+) ?([dhms])/gi)].reduce((at, [, n, unit]) => at + Number(n) * { d: DAY, h: 60 * MINUTE, m: MINUTE, s: 1000 }[unit.toLowerCase() as "d" | "h" | "m" | "s"], now);
  const [, month, day, year, hour, minute, half] = /(?:try again|resets?)(?: at| on)? (?:([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?,?(?: at)? )?(\d{1,2})(?::(\d{2}))? ?([ap]m)?\b/i.exec(text) ?? [];
  if (!hour || (!minute && !half)) return;
  const at = new Date(now);
  at.setHours(half ? (Number(hour) % 12) + (/p/i.test(half) ? 12 : 0) : Number(hour), Number(minute ?? 0), 0, 0);
  if (month) {
    const m = MONTHS.indexOf(month.toLowerCase());
    if (m < 0) return;
    at.setFullYear(Number(year ?? at.getFullYear()), m, Number(day));
    // Said in December, about January.
    if (!year && at.getTime() < now - 30 * DAY) at.setFullYear(at.getFullYear() + 1);
  } else if (at.getTime() < now - 15 * MINUTE) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/** When to carry on, if a limit is why the agent stopped and it's known when that resets. `told` is the time the agent gave apart from its message. */
export function limitEnds(text: string, told: number | undefined, known: Limit[] = [], now = Date.now()) {
  if (!told && (!HIT.test(text) || MONEY.test(text))) return;
  const full = known.flatMap((l) => (l.used >= 100 && l.resetsAt && l.resetsAt > now ? [l.resetsAt] : []));
  const at = told ?? timeIn(text, now) ?? (full.length ? Math.max(...full) : undefined);
  if (!at || at > now + 35 * DAY) return;
  // Clocks differ a little. One that should be over by now gets a moment longer, so it isn't tried over and over.
  return at > now ? at + MINUTE / 2 : now + 5 * MINUTE;
}

const RESET = ["You were cut short by a usage limit, which has reset.", "This was cut short by a usage limit."];
export const RAISED = ["I had you stopped at a limit on how many tokens you may use, and have now raised it.", "This was stopped at a limit on tokens."];

/** What to send once there's room again. `remembers` is whether the agent still knows what it was doing. */
export function afterLimit({ limited, agentId, team }: Pick<Thread, "agentId" | "team"> & { limited: NonNullable<Thread["limited"]> }, remembers: boolean, [told, telling] = RESET): Message {
  const { message } = limited;
  // Commands start over.
  if (message.text.startsWith("/") || message.display === "/compact") return message;
  const swarm = message.display?.startsWith("/swarm ");
  const shown = { display: swarm ? message.display : "Carry on where you left off", goal: message.goal, resumes: message };
  if (remembers && !team && agentId === limited.agentId) return { ...shown, text: `${told} Carry on where you left off.` };
  return { ...shown, text: `${telling} Look at what's done already, and carry on from there:\n\n${message.text}`, files: message.files };
}

/** Whether it's time. One that's been over for longer than a day waits for you, since you may have moved on. */
export const isDue = ({ limited, settled }: Pick<Thread, "limited" | "settled">, now = Date.now()) => !!limited && !settled && now >= limited.until && !isStale(limited, now);
export const isStale = ({ until }: { until: number }, now = Date.now()) => now - until > DAY;
