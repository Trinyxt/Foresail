/** Chats in windows of their own, to put on another screen. The main window draws what's in them, so an agent doesn't notice when its chat moves. */
import { dressFonts } from "./fonts";
import { own, type Win } from "./frames";
import { native } from "./native";
import { elsewhere, go, leaveSplit, patchThread, threadById, useStore } from "./store";

export const inOwnWindow = (id: string) => useStore.getState().windows.includes(id);
/** The page a chat is on. */
export const docOf = (id: string) => own.get(id)?.document ?? document;
/** The window that's in use, or the main one. */
export const frontWindow = (): Win => [...own.values()].find((w) => !w.closed && w.document.hasFocus()) ?? window;
/** Whether you're in any of the app's windows. */
export const inApp = () => document.hasFocus() || frontWindow() !== window;

const forget = (id: string) => {
  own.delete(id);
  useStore.setState((s) => ({ windows: s.windows.filter((w) => w !== id), changesIn: s.changesIn.filter((w) => w !== id) }));
};

/** Has to start from a click, or the web view may refuse. */
export async function openWindow(id: string) {
  const thread = threadById(id);
  if (!thread) return;
  if (inOwnWindow(id)) return native.chatWindow(id, "focus");
  // Nobody else can know this address, so nobody else gets a window that's part of the app.
  const address = `about:blank#${crypto.randomUUID()}`;
  await native.expectWindow(id, address);
  const w = window.open(address, `chat-${id}`, "popup,width=760,height=840") as Win | null;
  if (!w) throw new Error("Windows didn't let the chat open in its own window.");
  const page = w.document;
  page.title = thread.title;
  page.documentElement.lang = document.documentElement.lang;
  const looks = [...document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>("link[rel=stylesheet], style")].map((el) => {
    const copy = page.importNode(el, true);
    if ("href" in el) (copy as HTMLLinkElement).href = el.href;
    const ready = "href" in el ? new Promise((done) => (copy.addEventListener("load", done), copy.addEventListener("error", done), setTimeout(done, 3000))) : undefined;
    page.head.append(copy);
    return ready;
  });
  const root = page.createElement("div");
  root.id = "root";
  page.body.append(root);
  dress(w);
  dressFonts(page);
  const look = () => page.documentElement.toggleAttribute("data-away", !page.hasFocus());
  w.addEventListener("focus", () => (look(), useStore.getState().threads.find((t) => t.id === id)?.unread && go({ page: "thread", id })));
  w.addEventListener("blur", look);
  await Promise.all(looks);
  if (w.closed || !threadById(id)) return native.chatWindow(id, "close");

  // It's in one place at a time.
  const { view } = useStore.getState();
  if (threadById(id)?.group) leaveSplit(id);
  own.set(id, w);
  useStore.setState((s) => ({
    windows: [...s.windows, id],
    ...(view.page === "thread" && view.id === id && s.view.page === "thread" && s.view.id === id && { view: { page: "home" as const } }),
    ...(s.preview === id && { preview: null }),
  }));
  await native.chatWindow(id, "show", useStore.getState().settings.zoom, threadById(id)?.title);
  if (threadById(id)?.onTop) await native.chatWindow(id, "above");
}

/** Whether its window stays above every other one, those of other apps too. */
export async function keepOnTop(id: string, on: boolean) {
  await native.chatWindow(id, on ? "above" : "level");
  patchThread(id, () => ({ onTop: on || undefined }));
}

/** Closes it. The chat carries on, and is in the sidebar as ever. */
export const closeWindow = (id: string) => native.chatWindow(id, "close");

export async function putBack(id: string) {
  await closeWindow(id);
  forget(id);
  go({ page: "thread", id });
  native.chatWindow("", "focus");
}

/** Colours and sizes are set on the page itself. */
function dress(w: Win) {
  const [from, to] = [document.documentElement, w.document.documentElement];
  for (const name of ["data-theme", "style"]) {
    const value = from.getAttribute(name);
    if (value !== null) to.setAttribute(name, value);
  }
}

/** Shows or hides what changed, next to a chat in its own window. */
export const showChanges = (id: string, on = !useStore.getState().changesIn.includes(id)) =>
  useStore.setState((s) => ({ changesIn: [...s.changesIn.filter((c) => c !== id), ...(on ? [id] : [])], ...(on && { aside: s.aside === id ? null : s.aside, subagents: s.subagents?.threadId === id ? null : s.subagents }) }));

export async function connectWindows() {
  const main = () => frontWindow() !== window && native.chatWindow("", "focus");
  elsewhere.show = (id) => own.has(id) && (native.chatWindow(id, "focus"), true);
  elsewhere.main = main;
  await native.onChatWindowClosed(forget);
  new MutationObserver(() => own.forEach(dress)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
  useStore.subscribe((now, before) => {
    if (now.fonts !== before.fonts) own.forEach((w) => dressFonts(w.document));
    if (now.settings.zoom !== before.settings.zoom) now.windows.forEach((id) => native.chatWindow(id, "zoom", now.settings.zoom));
    if (now.settingsOpen && !before.settingsOpen) main();
    if (now.threads !== before.threads) for (const id of now.windows) {
      const [t, was] = [now, before].map((s) => s.threads.find((t) => t.id === id));
      if (!t) closeWindow(id);
      else if (t.title !== was?.title) native.chatWindow(id, "title", undefined, t.title);
    }
  });
}
