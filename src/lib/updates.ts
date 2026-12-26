import { native } from "./native";
import { flush, useStore } from "./store";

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
    if (!found.ready) {
      show({ step: "downloading", version });
      await native.updateDownload();
    }
    show({ step: "ready", version });
  } catch (e) {
    console.error("Couldn't update", e);
    // One that's already waiting is still good.
    show(before.step === "ready" ? before : asked ? { note: why(e) } : {});
  }
}

export async function relaunch() {
  await flush();
  await native.updateRelaunch().catch((e) => show({ note: why(e) }));
}

/** Once the app has settled, then a few times a day. */
export function keepUpdated() {
  setTimeout(checkForUpdates, 8000);
  setInterval(checkForUpdates, 4 * 3600_000);
}
