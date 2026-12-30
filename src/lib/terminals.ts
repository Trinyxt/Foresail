import { winOf } from "./frames";
import type { FitAddon } from "@xterm/addon-fit";
import type { ITheme, Terminal } from "@xterm/xterm";
import { native, openLink } from "./native";
import { hearTerminal } from "./preview";
import { useStore } from "./store";

const LIGHT: ITheme = {
  black: "#14181a", red: "#b02a1a", green: "#0b6b40", yellow: "#805800", blue: "#1a4fd6", magenta: "#7a35d9", cyan: "#0b6a77", white: "#5d686c",
  brightBlack: "#5d686c", brightRed: "#c4311f", brightGreen: "#0a7747", brightYellow: "#8a5f00", brightBlue: "#1f5eff", brightMagenta: "#8a4dff", brightCyan: "#0a7685", brightWhite: "#14181a",
};
const DARK: ITheme = {
  black: "#161a1c", red: "#ff8d78", green: "#5cc795", yellow: "#f0c050", blue: "#86aaff", magenta: "#c3a0ff", cyan: "#62cfdb", white: "#d5dbdd",
  brightBlack: "#98a3a8", brightRed: "#ffa796", brightGreen: "#7fdcb0", brightYellow: "#ffd573", brightBlue: "#a8c2ff", brightMagenta: "#d6bfff", brightCyan: "#8be2eb", brightWhite: "#ffffff",
};

/** The theme's code font. */
const codeFont = () => getComputedStyle(document.documentElement).getPropertyValue("--code").trim();

/** The terminal sits on a panel, so it takes the panel's colours. */
function colours(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const [raised, ink] = ["--raised", "--ink"].map((v) => css.getPropertyValue(v).trim());
  const dark = document.documentElement.dataset.theme === "dark";
  return { ...(dark ? DARK : LIGHT), background: raised, cursorAccent: raised, foreground: ink, cursor: ink, selectionBackground: ink + (dark ? "38" : "2e") };
}

interface Session {
  term: Terminal;
  fit: FitAddon;
  /** The terminal's own element. It moves in and out of the page, so nothing is lost when it's hidden. */
  el: HTMLDivElement;
  cwd: string;
  /** Keystrokes go one after another, so fast typing can't arrive out of order. */
  queue: Promise<unknown>;
}

const sessions = new Map<string, Session>();

/** Big, and only needed once a terminal is opened. */
const load = () => Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/addon-web-links")]);

const mark = (id: string, running: boolean) => useStore.setState((s) => ({ shells: { ...s.shells, [id]: running } }));

async function start(id: string, s: Session) {
  mark(id, true);
  try {
    await native.openTerminal(id, s.cwd, s.term.cols, s.term.rows, (data) => {
      const bytes = new Uint8Array(data);
      hearTerminal(id, bytes);
      s.term.write(bytes);
    });
    // It may have been resized while the shell was starting.
    native.resizeTerminal(id, s.term.cols, s.term.rows);
  } catch (e) {
    mark(id, false);
    s.term.writeln(`\r\n${e}\r\nPress Enter to try again.`);
  }
}

/** Shows a thread's terminal inside `host`, starting its shell the first time. */
export async function showTerminal(id: string, cwd: string, host: HTMLElement) {
  const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await load();
  // Closed again before it was ready.
  if (!host.isConnected) return;
  let s = sessions.get(id);
  if (s) {
    host.append(s.el);
    // Tells it when it's in another window now.
    if (s.term.element) s.term.open(s.el);
  } else {
    const term = new Terminal({
      theme: colours(),
      fontFamily: codeFont(), fontSize: useStore.getState().settings.terminalText, lineHeight: 1.35, scrollback: 10_000, cursorBlink: true, minimumContrastRatio: 4.5,
    });
    const fit = new FitAddon();
    const el = host.ownerDocument.createElement("div");
    el.className = "h-full";
    s = { term, fit, el, cwd, queue: Promise.resolve() };
    sessions.set(id, s);
    const own = s;
    host.append(el);
    // Cells are measured from the font, so it has to be there first.
    await host.ownerDocument.fonts.load(`13px ${codeFont()}`).catch(() => {});
    if (sessions.get(id) !== own) return;
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_, url) => openLink(url)));
    term.open(el);
    fit.fit();

    term.attachCustomKeyEventHandler((e) => {
      if (!e.ctrlKey || e.altKey) return true;
      const key = e.key.toLowerCase();
      if (key === "j" && !e.shiftKey) return false; // shows and hides the terminal
      if (key === "v") return false; // the browser's own paste
      if (key === "c" && term.hasSelection()) {
        if (e.type === "keydown") {
          winOf(el).navigator.clipboard.writeText(term.getSelection());
          term.clearSelection();
          e.preventDefault();
        }
        return false;
      }
      return true;
    });
    term.onData((data) => {
      if (!useStore.getState().shells[id]) {
        if (data === "\r") {
          term.reset();
          start(id, own);
        }
        return;
      }
      own.queue = own.queue.then(() => native.writeTerminal(id, data)).catch(() => {});
    });
    term.onResize(({ cols, rows }) => native.resizeTerminal(id, cols, rows));
    start(id, own);
  }
  s.term.focus();
}

export function fitTerminal(id: string) {
  const s = sessions.get(id);
  if (s?.term.element && s.el.isConnected && s.el.clientHeight > 20) s.fit.fit();
}

export function endTerminal(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  native.endTerminal(id);
  s.term.dispose();
  s.el.remove();
  mark(id, false);
}

export async function connectTerminals() {
  await native.onTerminalEnded((id) => {
    mark(id, false);
    sessions.get(id)?.term.write("\r\n\x1b[90mThe shell has ended. Press Enter to start a new one.\x1b[0m\r\n");
  });
  useStore.subscribe((s, prev) => {
    if (s.settings.terminalText !== prev.settings.terminalText)
      sessions.forEach(({ term }, id) => {
        term.options.fontSize = s.settings.terminalText;
        fitTerminal(id);
      });
    if (s.look === prev.look && s.fonts === prev.fonts) return;
    sessions.forEach(({ term }) => (term.options.theme = colours()));
    const font = codeFont();
    // Measured from the font, so it has to be there first.
    document.fonts.load(`13px ${font}`).catch(() => {}).then(() => {
      if (font !== codeFont()) return;
      sessions.forEach(({ term }, id) => {
        if (term.options.fontFamily === font && s.fonts === prev.fonts) return;
        // It only measures again when the name changes, and a font can arrive under the name it already had.
        term.options.fontFamily = "monospace";
        term.options.fontFamily = font;
        fitTerminal(id);
      });
    });
  });
}

/** Opens a thread's terminal and runs a command in it, once its shell is ready. */
export async function runInTerminal(id: string, command: string) {
  const wasRunning = useStore.getState().shells[id];
  useStore.setState((s) => ({ terminals: { ...s.terminals, [id]: true } }));
  for (let i = 0; i < 100 && !useStore.getState().shells[id]; i++) await new Promise((r) => setTimeout(r, 100));
  if (!wasRunning) await new Promise((r) => setTimeout(r, 900));
  await native.writeTerminal(id, command + "\r");
}
