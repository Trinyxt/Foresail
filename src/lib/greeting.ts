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

let line = "";

/** What the new chat page says. Picked at random each time the app opens, and never the same twice running. */
export function greeting() {
  if (line) return line;
  const last = (JSON.parse(localStorage.getItem(KEY) ?? "{}") as { line?: string }).line;
  const others = LINES.filter((l) => l !== last);
  line = others[Math.floor(Math.random() * others.length)];
  localStorage.setItem(KEY, JSON.stringify({ line }));
  return line;
}
