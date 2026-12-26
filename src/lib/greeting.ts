const LINES = [
  "What needs doing?",
  "What are we building?",
  "Where are we headed?",
  "What's on your mind?",
  "What's the plan?",
  "What's broken today?",
  "Ready to set sail?",
  "What's next?",
  "Got an idea?",
  "Where do we start?",
  "What should we fix?",
  "What's on deck?",
  "Anything bugging you?",
  "What are we shipping?",
  "What would help today?",
  "What's the big idea?",
  "Something to untangle?",
  "Let's make something",
  "Which way today?",
  "What's been waiting?",
  "What's worth trying?",
  "Who's doing what today?",
  "Fair winds. What's first?",
];

const KEY = "greeting";

/** What the new chat page says. Picked at random each day, and never the same two days running. */
export function greeting() {
  const day = new Date().toDateString();
  const last = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { day?: string; line?: string };
  if (last.day === day && last.line) return last.line;
  const others = LINES.filter((l) => l !== last.line);
  const line = others[Math.floor(Math.random() * others.length)];
  localStorage.setItem(KEY, JSON.stringify({ day, line }));
  return line;
}
