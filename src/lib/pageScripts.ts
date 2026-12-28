/** What runs inside a page an agent looks at. Kept as text, so nothing that builds the app can change it. */

/** Before the page's own code: remembers what goes wrong, and answers boxes that would wait for a person. */
export const LISTEN = String.raw`(() => {
  if (window !== top || window.__look) return;
  const said = [];
  const note = (text) => {
    text = String(text).replace(/\s+/g, " ").trim().slice(0, 400);
    const same = said.find((s) => s.text === text);
    if (same) same.times++;
    else if (text && said.length < 30) said.push({ text, times: 1 });
  };
  Object.defineProperty(window, "__look", { value: { said, all: [] } });
  const show = (v) => { if (v instanceof Error) return v.message; if (typeof v !== "object" || !v) return String(v); try { return JSON.stringify(v); } catch { return String(v); } };
  const log = console.error;
  console.error = function (first, ...rest) {
    let n = 0;
    const text = typeof first === "string" ? first.replace(/%[sdifoOc]/g, (m) => { const v = rest[n++]; return m === "%c" ? "" : show(v); }) : show(first);
    note([text, ...rest.slice(n).map(show)].join(" "));
    return log.apply(this, arguments);
  };
  addEventListener("error", (e) => {
    const from = e.target !== window && e.target && (e.target.currentSrc || e.target.src || e.target.href);
    note(from ? "Couldn't load " + from : e.message + (e.filename ? " (" + e.filename.replace(location.origin, "") + ":" + e.lineno + ")" : ""));
  }, true);
  addEventListener("unhandledrejection", (e) => note("Unhandled rejection: " + show(e.reason)));
  const get = window.fetch;
  window.fetch = async function (what) {
    const name = String((what && what.url) || what).replace(location.origin, "");
    try {
      const answer = await get.apply(this, arguments);
      if (answer.status >= 400) note(answer.status + " from " + name);
      return answer;
    } catch (e) {
      if (!e || e.name !== "AbortError") note("Couldn't reach " + name);
      throw e;
    }
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (_, url) {
    this.addEventListener("loadend", () => this.status >= 400 && note(this.status + " from " + String(url).replace(location.origin, "")));
    return open.apply(this, arguments);
  };
  window.alert = (text) => note("It showed a message: " + text);
  window.confirm = (text) => (note("It asked this, and was told yes: " + text), true);
  window.prompt = (text, usual) => (note("It asked for text, and got what was filled in: " + text), usual || "");
  window.print = () => {};
  addEventListener("click", (e) => {
    const link = e.target.closest?.("a[href]");
    if (link && /^http/.test(link.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(link.hostname)) note("That link goes to " + link.href + ", which isn't opened here");
  });
})()`;

/** Resolves once nothing has changed for a moment. */
export const SETTLE = String.raw`new Promise((done) => {
  const end = Date.now() + 4000;
  let last = Date.now();
  const watch = new MutationObserver(() => (last = Date.now()));
  watch.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const look = () => {
    if ((document.readyState === "complete" && Date.now() - last > 350) || Date.now() > end) return watch.disconnect(), done(true);
    setTimeout(look, 60);
  };
  look();
})`;

/** Writes the page down: what it says, with a number on everything that can be used. */
export const READ = String.raw`((most) => {
  const look = window.__look || { said: [], all: [] };
  const all = (look.all = []);
  const lines = [];
  let words = "";
  const tidy = (t) => (t || "").replace(/\s+/g, " ").trim();
  const flush = () => { const t = tidy(words); words = ""; if (t) lines.push(t); };
  const USE = "a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=''],[contenteditable=true],[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=radio],[role=menuitem],[role=option],[role=combobox],[onclick]";
  // Without the things inside it, which speak for themselves.
  const label = (el) => { const l = el.labels?.[0]?.cloneNode(true); l?.querySelectorAll("input,select,textarea,button").forEach((x) => x.remove()); return l?.textContent; };
  const nameOf = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => id && document.getElementById(id)?.innerText).filter(Boolean).join(" ");
    return tidy(el.getAttribute("aria-label") || by || tidy(label(el)) || (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? "" : el.innerText) || el.title || el.placeholder || el.querySelector?.("img[alt]")?.alt || el.name || el.id).slice(0, 100);
  };
  const about = (el) => {
    const tag = el.tagName;
    const role = el.getAttribute("role");
    const type = tag === "A" ? "link" : tag === "INPUT" ? (/^(submit|button|reset)$/.test(el.type) ? "button" : /^(checkbox|radio|file|range|color|date)$/.test(el.type) ? el.type : "field") : tag === "TEXTAREA" || el.isContentEditable ? "field" : tag === "SELECT" ? "choice" : role || "button";
    const now = el.type === "password" ? (el.value ? "filled in" : "") : tag === "SELECT" ? '"' + tidy(el.selectedOptions[0]?.text) + '" of ' + [...el.options].slice(0, 12).map((o) => '"' + tidy(o.text) + '"').join(", ") : /^(checkbox|radio)$/.test(el.type) ? (el.checked ? "on" : "off") : type === "field" && el.value ? 'has "' + tidy(el.value).slice(0, 80) + '"' : "";
    const more = [now, el.getAttribute("aria-checked") === "true" && "on", (el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-current") || el.getAttribute("aria-pressed") === "true") && "selected", el.getAttribute("aria-expanded") === "true" && "open", (el.disabled || el.getAttribute("aria-disabled") === "true") && "disabled", tag === "INPUT" && el.type === "submit" && el.value && !nameOf(el) && el.value].filter(Boolean).join(", ");
    return "[" + (all.push(el) - 1) + "] " + type + ' "' + (nameOf(el) || (el.type === "submit" ? el.value || "Submit" : "")) + '"' + (more ? " (" + more + ")" : "");
  };
  const walk = (node) => {
    if (node.nodeType === 3) return void (words += node.data);
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|OPTION)$/.test(node.tagName)) return;
    if (node.checkVisibility && !node.checkVisibility({ visibilityProperty: true, opacityProperty: false }) && getComputedStyle(node).display !== "contents") return;
    if (node.tagName !== "BODY" && node.matches(USE)) {
      flush();
      lines.push(about(node));
      // A clickable card can have buttons of its own.
      for (const inner of node.querySelectorAll(USE)) if (inner.checkVisibility?.() !== false) lines.push(about(inner));
      return;
    }
    if (node.tagName === "LABEL" && node.control) return void (node.contains(node.control) && walk(node.control));
    if (/^(svg|CANVAS|VIDEO|IFRAME)$/.test(node.tagName)) return void (node.tagName !== "svg" && (flush(), lines.push("(" + { CANVAS: "drawing", VIDEO: "video", IFRAME: "page inside the page" }[node.tagName] + (node.title ? ' "' + node.title + '"' : "") + ")")));
    if (node.tagName === "IMG") return void (node.complete && !node.naturalWidth ? (flush(), lines.push('(broken picture "' + (node.alt || node.src) + '")')) : node.alt && (flush(), lines.push('(picture "' + tidy(node.alt) + '")')));
    const block = node.tagName === "BR" || !/^(inline|contents)/.test(getComputedStyle(node).display);
    if (block) flush();
    const head = /^H([1-6])$/.exec(node.tagName);
    if (head) words = "#".repeat(+head[1]) + " ";
    for (const child of (node.shadowRoot || node).childNodes) walk(child);
    if (block) flush();
  };
  if (document.body) walk(document.body);
  flush();
  let text = lines.join("\n");
  const left = text.length - most;
  if (left > 0) text = text.slice(0, most).replace(/\n[^\n]*$/, "") + "\n(" + left + " more characters)";
  const root = document.scrollingElement || document.documentElement;
  return {
    title: document.title, url: location.href, text, said: look.said.splice(0),
    across: innerWidth, wide: Math.round(root.scrollWidth - innerWidth), below: Math.round(root.scrollHeight - innerHeight - root.scrollTop),
  };
})`;

/** Finds what to use, by its number or by what it says, and where to point. */
export const FIND = String.raw`((target) => {
  const all = (window.__look && window.__look.all) || [];
  const tidy = (t) => (t || "").replace(/\s+/g, " ").trim().toLowerCase();
  const n = /^\[?(\d+)\]?$/.exec(String(target).trim());
  const names = (el) => [el.getAttribute("aria-label"), el.innerText, el.labels && el.labels[0]?.innerText, el.placeholder, el.title, el.value].map(tidy).filter(Boolean);
  const want = tidy(String(target).replace(/^"|"$/g, ""));
  const here = all.filter((e) => e.isConnected);
  const el = n ? all[+n[1]] : here.find((e) => names(e).includes(want)) || here.find((e) => names(e).some((x) => x.includes(want)));
  if (!el) return { error: "There's nothing like that on the page: " + target };
  if (!el.isConnected) return { error: "That isn't on the page any more. Look at it again for the new numbers." };
  if (el.disabled) return { error: "That's disabled: " + target };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const box = el.getClientRects()[0];
  if (!box) return { error: "That can't be seen right now: " + target };
  const x = Math.min(Math.max(box.left + box.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(box.top + box.height / 2, 1), innerHeight - 1);
  const hit = document.elementFromPoint(x, y);
  const over = hit && !el.contains(hit) && !hit.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(hit)));
  window.__look.now = el;
  return { x, y, choice: el.tagName === "SELECT", ...(over && { over: (hit.tagName.toLowerCase() + " " + tidy(hit.getAttribute("aria-label") || hit.innerText).slice(0, 60)).trim() }) };
})`;

/** Empties a field that was just clicked, or picks from a list, whose menu belongs to Windows and not to the page. */
export const FILL = String.raw`((text) => {
  const el = window.__look.now;
  if (el.tagName === "SELECT") {
    const want = text.trim().toLowerCase();
    const option = [...el.options].find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want) || [...el.options].find((o) => o.text.toLowerCase().includes(want));
    if (!option) return { error: 'It has no "' + text + '".' };
    el.value = option.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { done: true };
  }
  if (/^(date|time|datetime-local|month|week|color|range)$/.test(el.type)) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { done: true };
  }
  if (!el.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return { error: "Nothing can be typed there." };
  el.focus();
  if (el.select) el.select();
  else getSelection().selectAllChildren(el);
  return {};
})`;
