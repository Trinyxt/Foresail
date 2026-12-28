/** Lets agents see and use the page they're working on, in a browser of their own that nobody sees. */
import type { Caller, OwnTool } from "./bridge";
import { native } from "./native";
import { FILL, FIND, LISTEN, READ, SETTLE } from "./pageScripts";
import { localPage, pagesOf, portOf, reach } from "./preview";
import { patchThread, threadById, useStore } from "./store";

type Json = any;

export const hasPageTools = () => useStore.getState().settings.pageTools;

/** What agents are told, so they look by themselves. */
export const lookNote = "When you've changed something that shows on a web page, look at it with see_page before you say it's done, and fix what's wrong with it. If what you changed does something, try it with use_page. The project has to be running first, in the background. Don't look after changes that can't be seen.";

const SIZES = { desktop: { width: 1280, height: 800, scale: 0.8 }, tablet: { width: 820, height: 1180, scale: 0.75 }, phone: { width: 390, height: 844, scale: 1 } } as const;
type Size = keyof typeof SIZES;

/** The most of a page that's written down at once. */
const MOST = 6000;

interface Page {
  /** The address as the agent knows it, which can be on another computer. */
  url?: string;
  /** The port it's reached at here, and there. */
  ports?: [string, string];
  size?: Size;
  /** One thing at a time. */
  last: Promise<unknown>;
}
const pages = new Map<string, Page>();

/** The agent is done, so its browser goes too. */
export function closePage(run: string) {
  if (pages.delete(run)) native.pageClose(run).catch(() => {});
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run<T = Json>(id: string, script: string): Promise<T> {
  const { result, exceptionDetails } = await native.pageAsk(id, "Runtime.evaluate", { expression: script, awaitPromise: true, returnByValue: true, userGesture: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description?.split("\n")[0] ?? exceptionDetails.text ?? "The page couldn't be read.");
  return result?.value;
}

/** Waits until the page has stopped changing. Going to another one in the middle of that starts it over. */
async function settle(id: string) {
  await sleep(80);
  for (let n = 0; n < 5; n++) {
    try {
      if (await run(id, SETTLE)) return;
    } catch {
      await sleep(150);
    }
  }
}

/** The page this chat is about, when the agent doesn't say. */
function usual(by: Caller) {
  const { previews, served } = useStore.getState();
  return served[by.threadId]?.[0] ?? previews[by.threadId]?.url ?? pagesOf(threadById(by.threadId)?.items ?? [])[0];
}

const plain = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** Opens an address, which can also be only the end of one, like "/about". */
async function visit(by: Caller, page: Page, asked: unknown) {
  const text = typeof asked === "string" ? asked.trim() : "";
  const from = page.url ?? usual(by);
  const url = text.startsWith("/") && from ? new URL(text, from).href : text ? localPage(text) : from;
  if (!url) throw new Error(text ? "Only pages on this computer can be opened, like http://localhost:3000." : "No page is running yet, as far as Foresail knows. Start the project in the background, then say its address, like http://localhost:3000.");
  if (!localPage(url)) throw new Error("Only pages on this computer can be opened, like http://localhost:3000.");
  const there = await reach(url, threadById(by.threadId)?.cwd ?? "");
  if (!(await native.previewReady(portOf(there)))) throw new Error(`Nothing answers at ${plain(url)}. Start the project first, in the background so that it keeps running.`);
  const { errorText } = await native.pageAsk(by.run, "Page.navigate", { url: there });
  if (errorText && errorText !== "net::ERR_ABORTED") throw new Error(`${plain(url)} couldn't be opened: ${errorText}`);
  page.url = url;
  page.ports = [new URL(there).host, new URL(url).host];
  await settle(by.run);
}

async function resize(id: string, page: Page, size: Size) {
  if (page.size === size) return;
  page.size = size;
  const { width, height } = SIZES[size];
  await native.pageAsk(id, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: size === "phone" });
  await native.pageAsk(id, "Emulation.setTouchEmulationEnabled", { enabled: size === "phone" });
}

/** Models that can't see get an error for a picture, and then can't carry on with the chat at all. So it takes knowing that one can. */
function canSee({ agent, model = "" }: Caller) {
  const known = useStore.getState().catalogs[agent.id]?.models.find((m) => m.id === model)?.sees;
  if (known !== undefined) return known;
  return /claude|gpt-|gemini/i.test(model) || (!model && !agent.server && agent.driver === "codex");
}

/** What it looks like now, in words and as a picture. */
async function report(by: Caller, page: Page, picture: boolean, did = "") {
  const id = by.run;
  const seen = await run(id, `${READ}(${MOST})`);
  const [here, there] = page.ports ?? ["", ""];
  const url = String(seen.url).replace(here, there);
  if (localPage(url)) page.url = url;
  const { width, height, scale } = SIZES[page.size!];
  const wrong: string[] = [
    ...seen.said.map((s: { text: string; times: number }) => s.text.replaceAll(here, there) + (s.times > 1 ? ` (${s.times} times)` : "")),
    ...(seen.across > width * 1.2 ? [`It isn't made for a screen this small: it's laid out ${seen.across} pixels wide and shrunk. It's probably missing <meta name="viewport" content="width=device-width">.`] : []),
    ...(seen.wide > 1 ? [`The page is ${seen.wide} pixels wider than the window, so it scrolls sideways.`] : []),
  ];
  const text = [
    did,
    `"${seen.title}" at ${url}, ${width} by ${height}${seen.below > 20 ? `, with ${seen.below} more pixels below` : ""}`,
    wrong.length && `Problems:\n${wrong.map((w) => `- ${w}`).join("\n")}`,
    seen.text ? `On the page:\n${seen.text}` : "The page is empty.",
  ].filter(Boolean).join("\n\n");
  // What's in the chat is for the person too, so there's always one there.
  const at = await native.pageAsk(id, "Page.getLayoutMetrics");
  const { pageX = 0, pageY = 0, clientWidth = width, clientHeight = height } = at.cssVisualViewport ?? {};
  const shot: string | undefined = await native.pageAsk(id, "Page.captureScreenshot", { format: "jpeg", quality: 72, clip: { x: pageX, y: pageY, width: clientWidth, height: clientHeight, scale: (scale * width) / clientWidth } }).then((r) => r.data, () => undefined);
  if (shot) await keep(by, shot).catch(() => {});
  const show = picture && !!shot && canSee(by);
  return { text: picture && !show ? `${text}\n\n(No picture, ${shot ? "because Foresail doesn't know whether your model can see" : "because it couldn't be taken"}. Go by the words.)` : text, ...(show && { picture: { data: shot!, type: "image/jpeg" } }) };
}

export const LOOKS = /^(Look at|Try) the page$/;

/** Shows the person what the agent saw, with the step it belongs to. */
async function keep(by: Caller, data: string) {
  const path = await native.saveUpload("Page.jpeg", data);
  const file = { name: "What the agent saw", path, image: "image/jpeg" };
  patchThread(by.threadId, (t) => {
    const at = t.items.findLastIndex((i) => i.kind === "tool" && i.state === "running" && LOOKS.test(i.label));
    return at < 0 ? {} : { items: t.items.map((i, n) => (n === at && i.kind === "tool" ? { ...i, picture: file } : i)) };
  });
}

/** Runs one after another, in this agent's own browser. */
function inPage<T>(by: Caller, job: (page: Page) => Promise<T>): Promise<T> {
  const page = pages.get(by.run) ?? { last: Promise.resolve() };
  const isNew = !pages.has(by.run);
  pages.set(by.run, page);
  const next = page.last.then(async () => {
    if (isNew) {
      await native.pageOpen(by.run);
      await native.pageAsk(by.run, "Page.enable");
      await native.pageAsk(by.run, "Page.addScriptToEvaluateOnNewDocument", { source: LISTEN });
    }
    if (!pages.has(by.run)) throw new Error("The page was closed.");
    return job(page);
  });
  page.last = next.catch(() => {
    // One that never opened gets another chance.
    if (isNew && !page.size) closePage(by.run);
  });
  return next;
}

const sizeOf = (asked: unknown, now: Size = "desktop"): Size => (typeof asked === "string" && asked in SIZES ? (asked as Size) : now);

const KEYS: Record<string, [code: string, number: number, text?: string]> = { Enter: ["Enter", 13, "\r"], Tab: ["Tab", 9], Escape: ["Escape", 27], Backspace: ["Backspace", 8], Delete: ["Delete", 46], ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39], Home: ["Home", 36], End: ["End", 35], PageUp: ["PageUp", 33], PageDown: ["PageDown", 34], Space: ["Space", 32, " "] };

async function press(id: string, asked: string) {
  const parts = asked.trim().split("+").map((p) => p.trim());
  const key = parts.pop()!;
  const modifiers = parts.reduce((sum, p) => sum | ({ alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 }[p.toLowerCase()] ?? 0), 0);
  const known = Object.keys(KEYS).find((k) => k.toLowerCase() === key.toLowerCase());
  if (!known && key.length !== 1) throw new Error(`There's no key called ${key}. Use one like ${Object.keys(KEYS).slice(0, 4).join(", ")} or a letter.`);
  const [code, number, text] = known ? KEYS[known] : [/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : "", key.toUpperCase().charCodeAt(0), key];
  const about = { key: known === "Space" ? " " : (known ?? key), code, windowsVirtualKeyCode: number, modifiers };
  await native.pageAsk(id, "Input.dispatchKeyEvent", { type: text && !(modifiers & 7) ? "keyDown" : "rawKeyDown", ...about, ...(text && !(modifiers & 7) && { text }) });
  await native.pageAsk(id, "Input.dispatchKeyEvent", { type: "keyUp", ...about });
}

/** Points at something and clicks it, the way a person would. */
async function click(id: string, target: string) {
  const at = await run(id, `${FIND}(${JSON.stringify(target)})`);
  if (at.error) throw new Error(at.error);
  if (at.over) throw new Error(`"${target}" is covered by something else: ${at.over}`);
  if (at.choice) return;
  const mouse = (type: string, more = {}) => native.pageAsk(id, "Input.dispatchMouseEvent", { type, x: at.x, y: at.y, ...more });
  await mouse("mouseMoved");
  await mouse("mousePressed", { button: "left", buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", { button: "left", clickCount: 1 });
}

const STEPS = ["click", "type", "press", "scroll", "open"] as const;

async function step(by: Caller, page: Page, s: Json): Promise<string> {
  const id = by.run;
  const target = s?.target === undefined ? "" : String(s.target);
  const text = s?.text === undefined ? "" : String(s.text);
  switch (s?.do) {
    case "click":
      await click(id, target);
      await settle(id);
      return `Clicked ${target}`;
    case "type": {
      await click(id, target);
      const did = await run(id, `${FILL}(${JSON.stringify(text)})`);
      if (did?.error) throw new Error(did.error);
      if (!did?.done) await (text ? native.pageAsk(id, "Input.insertText", { text }) : press(id, "Delete"));
      await settle(id);
      return `Typed into ${target}`;
    }
    case "press":
      await press(id, text || target);
      await settle(id);
      return `Pressed ${text || target}`;
    case "scroll":
      await run(id, `scrollBy({ top: innerHeight * ${/^up$/i.test(text || target) ? -0.8 : 0.8}, behavior: "instant" })`);
      await settle(id);
      return `Scrolled ${/^up$/i.test(text || target) ? "up" : "down"}`;
    case "open":
      await visit(by, page, target || text);
      return `Opened ${target || text}`;
    default:
      throw new Error(`"do" has to be one of ${STEPS.join(", ")}.`);
  }
}

const SIZE = { type: "string", enum: Object.keys(SIZES), description: "desktop if left out" };

export const LOOK: OwnTool[] = [
  {
    name: "see_page",
    hint: "Opens a page of the project that's running on this computer, and shows it to you: a picture, what it says, errors from its console, and numbers for use_page. Use it by yourself after changing something that can be seen.",
    takes: { url: { type: "string", description: "Like http://localhost:3000/about, or only /about. The project's page if left out." }, size: SIZE, picture: { type: "boolean", description: "false for words only, which costs fewer tokens" } },
    reads: true,
    run: ({ url, size, picture }, by) =>
      inPage(by, async (page) => {
        await resize(by.run, page, sizeOf(size));
        await visit(by, page, url);
        return report(by, page, picture !== false && picture !== "false");
      }),
  },
  {
    name: "use_page",
    hint: "Uses the page you opened with see_page, one step after another, and says what it's like afterwards.",
    takes: {
      steps: { type: "array", items: { type: "object", properties: { do: { type: "string", enum: STEPS }, target: { type: "string", description: "What to click or type into: its number, or what it says. For open, an address." }, text: { type: "string", description: "What to type, a key like Enter or ctrl+a, or up or down" } }, required: ["do"] } },
      size: { ...SIZE, description: "To see it at another size" },
      picture: { type: "boolean", description: "true for a picture too" },
    },
    needs: ["steps"],
    run: ({ steps, size, picture }, by) =>
      inPage(by, async (page) => {
        const all: Json[] = typeof steps === "string" ? JSON.parse(steps) : steps;
        if (!Array.isArray(all) || all.length > 30) throw new Error('"steps" has to be a list of up to 30 steps.');
        const first = !page.url;
        await resize(by.run, page, sizeOf(size, page.size));
        if (first && all[0]?.do !== "open") throw new Error("Open the page with see_page first.");
        const did: string[] = [];
        for (const s of all) {
          try {
            did.push(await step(by, page, s));
          } catch (e) {
            // What did work has happened, so it has to be known.
            if (!page.url) throw e;
            const { text } = await report(by, page, false);
            throw new Error(`${did.length ? `${did.join(". ")}. Then this didn't work` : "This didn't work"}: ${e instanceof Error ? e.message : e}\n\n${text}`);
          }
        }
        return report(by, page, picture === true || picture === "true", did.length ? `${did.join(". ")}.` : "");
      }),
  },
];
