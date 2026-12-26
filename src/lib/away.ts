import { native } from "./native";
import { flush, useStore } from "./store";

/** Marks the page while you're in another window, so nothing keeps moving that nobody looks at. */
export function watchAway() {
  const root = document.documentElement;
  const look = () => {
    const away = !document.hasFocus() || document.visibilityState !== "visible";
    if (away === root.hasAttribute("data-away")) return;
    root.toggleAttribute("data-away", away);
    // The glints start over, all at the same moment.
    if (!away) for (const a of document.getAnimations()) if (a instanceof CSSAnimation && a.animationName === "travel") a.startTime = 0;
  };
  addEventListener("focus", look);
  addEventListener("blur", look);
  document.addEventListener("visibilitychange", look);
  look();
}

/** Keeps the tray icon in step with the setting. */
export async function connectTray() {
  const set = (on: boolean) => native.setTray(on).catch((e) => console.error("Couldn't change the tray icon", e));
  await native.onQuit(() => flush().finally(native.quit));
  if (useStore.getState().settings.tray) await set(true);
  useStore.subscribe((now, before) => {
    if (now.settings.tray !== before.settings.tray) set(now.settings.tray);
  });
}
