/** The windows chats have to themselves. They're all drawn from here, so when the main one is hidden, one of them has to keep time for anything that moves. Has to load before anything that asks for frames. */
export type Win = Window & typeof globalThis;

/** By chat. */
export const own = new Map<string, Win>();

/** The window something is drawn in. */
export const winOf = (el: Element | null | undefined): Win => (el?.ownerDocument.defaultView as Win | null | undefined) ?? window;

if (typeof requestAnimationFrame === "function") {
  const real = window.requestAnimationFrame.bind(window);
  const drop = window.cancelAnimationFrame.bind(window);
  const waiting = new Map<number, { run: FrameRequestCallback; stop: () => void }>();
  let ids = 0;
  const ask = (id: number, run: FrameRequestCallback) => {
    const seen = document.hidden ? [...own.values()].find((w) => !w.closed && !w.document.hidden) : undefined;
    // Each window counts time from when it was opened, and this one's clock is the one that's used.
    const now = () => waiting.delete(id) && run(performance.now());
    const n = seen ? seen.requestAnimationFrame(now) : real(now);
    waiting.set(id, { run, stop: () => (seen ? seen.cancelAnimationFrame(n) : drop(n)) });
  };
  window.requestAnimationFrame = (run) => (ask(++ids, run), ids);
  window.cancelAnimationFrame = (id) => (waiting.get(id)?.stop(), void waiting.delete(id));
  const again = () => [...waiting].forEach(([id, w]) => (w.stop(), ask(id, w.run)));
  document.addEventListener("visibilitychange", again);
}
