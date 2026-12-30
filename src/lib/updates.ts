import { version as APP } from "../../package.json";
import { native } from "./native";
import { unsentPoints } from "./point";
import { useRemote } from "./remote";
import { unsent } from "./runner";
import { flush, unsentFiles, useStore, type View } from "./store";
import type { Message } from "./types";

export interface UpdateState {
  step?: "checking" | "downloading" | "ready" | "manual";
  version?: string;
  /** What came of the last check, when there's nothing to do. */
  note?: string;
}

const show = (update: UpdateState) => useStore.setState({ update });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Looks for a new version and downloads it. On its own it stays quiet about anything that goes wrong. */
export async function checkForUpdates(asked = false) {
  const before = useStore.getState().update;
  if (before.step === "checking" || before.step === "downloading") return;
  if (asked) show({ step: "checking" });
  try {
    const found = await native.updateCheck();
    if (!found) return show(asked ? { note: "You have the newest version" } : {});
    const { version } = found;
    if (!found.automatic) return show({ step: "manual", version });
    if (found.ready && before.step === "ready" && before.version === version) return;
    if (!found.ready) {
      show({ step: "downloading", version });
      await native.updateDownload();
    }
    show({ step: "ready", version });
    failed = 0;
  } catch (e) {
    // Every minute at first, then less and less often, up to every hour.
    rest = Date.now() + Math.min(2 ** failed++, 60) * MINUTE;
    console.error("Couldn't update", e);
    // One that's already waiting is still good.
    show(before.step === "ready" ? before : asked ? { note: why(e) } : {});
  }
}

/** What the app looks like again after an update. */
export interface Comeback { view: View; sidebar: boolean; panel: boolean; unsent: [string, Message][] }

/** Closes the app, installs the update and opens it again the way it was. Quietly means without the boat, or getting in front of anything. */
export async function relaunch(quiet = false) {
  const { view, sidebar, panel, update } = useStore.getState();
  await flush();
  if (quiet) localStorage.setItem("opened", update.version!);
  await native.updateRelaunch(quiet, { view, sidebar, panel, unsent: [...unsent] }).catch((e) => (console.error("Couldn't update", e), quiet ? (stuck = update.version) : show({ note: why(e) })));
}

let back: Awaited<ReturnType<typeof native.cameBack>> = null;
/** A version that didn't get installed by itself. It isn't tried again until it's asked for, or the app closes. */
let stuck: string | undefined;

/** Before anything is drawn, so the message box starts with what was in it. */
export async function comeBack() {
  back = await native.cameBack().catch((e) => (console.error("Couldn't read how the app was", e), null));
  for (const [id, message] of back?.page.unsent ?? []) {
    unsent.set(id, message);
    unsentFiles.push(...(message.files ?? []).map((f) => f.path));
  }
}

/** Once the chats are there. */
export async function settleIn() {
  if (!back) return;
  const { version, quiet, page } = back;
  const { threads, folders } = useStore.getState();
  useStore.setState({ sidebar: page.sidebar, panel: page.panel });
  const { view } = page;
  if (view.page === "thread" ? threads.some((t) => t.id === view.id) : view.page === "home" && folders.some((f) => f.id === view.folder)) useStore.setState({ view });
  if (!quiet) return;
  if (version === APP) useStore.setState({ updated: version });
  else stuck = version;
  // Two frames, so it has been drawn. A window that isn't showing may not get any, so not for long.
  await Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), new Promise((done) => setTimeout(done, 400))]);
  await native.arrived();
}

const MINUTE = 60_000;
let failed = 0;
let rest = 0;
let touched = Date.now();

/** Nothing would be lost or interrupted by closing the app for a moment. */
export function calm(now = Date.now()) {
  const s = useStore.getState();
  if (now - touched < (document.hasFocus() ? 10 : 3) * MINUTE) return false;
  if (s.view.page === "agents" || s.settingsOpen || s.windows.length || s.preview || s.selecting || s.renaming || s.renamingFolder || s.menu || s.palette) return false;
  if (document.querySelector("dialog[open], [role=dialog], form")) return false;
  // Someone is partway up a chat, and would lose their place.
  if ([...document.querySelectorAll("[data-scroller]")].some((e) => e.scrollHeight - e.scrollTop - e.clientHeight > 80)) return false;
  if (Object.values(s.shells).some(Boolean) || Object.keys(s.hosts).length || [...unsentPoints.values()].some((p) => p.length)) return false;
  if (useRemote.getState().phones.some((p) => p.here)) return false;
  return !s.threads.some((t) => t.status === "working" || t.status === "waiting" || t.limited || t.queue.length || t.held?.length || t.items.some((i) => "state" in i && i.state === "running"));
}

/** Switches to a version that's ready, if this is a good moment. */
export function updateQuietly(now = Date.now()) {
  const { update, settings } = useStore.getState();
  if (settings.updateAway && update.step === "ready" && update.version !== stuck && calm(now)) return relaunch(true);
}

/** As soon as the app opens, then every minute. */
export function keepUpdated() {
  const used = () => void (touched = Date.now());
  for (const what of ["pointermove", "pointerdown", "keydown", "wheel", "focus", "blur"]) addEventListener(what, used, { passive: true, capture: true });
  checkForUpdates();
  setInterval(() => {
    if (Date.now() >= rest) checkForUpdates();
    updateQuietly();
  }, MINUTE);
}
