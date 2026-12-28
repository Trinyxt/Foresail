// Sleeps in the page that's shown in the preview, until the person wants to point at a part of it.
// Then it says which part they clicked. It can't do anything in the app, and the app only listens while they're pointing.
(() => {
  if (window === top || parent !== top) return;
  let on = false, app = "", marks = [], under = null, timer = 0;
  let host, layer, sheet;
  const tidy = (t, most) => String(t || "").replace(/\s+/g, " ").trim().slice(0, most);
  const only = (s, el) => { try { const all = document.querySelectorAll(s); return all.length === 1 && all[0] === el; } catch { return false; } };

  /** The shortest way to find it again. */
  const selector = (el) => {
    const steps = [];
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const tag = CSS.escape(at.localName);
      const test = at.getAttribute("data-testid");
      const named = [at.id && !/\d{3}|^:|^radix|^react/.test(at.id) && "#" + CSS.escape(at.id), test && '[data-testid="' + CSS.escape(test) + '"]'].filter(Boolean).find((s) => only(s, at));
      const same = at.parentElement ? [...at.parentElement.children].filter((c) => c.localName === at.localName) : [at];
      steps.unshift(named || (same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(at) + 1) + ")" : tag));
      const whole = steps.join(" > ");
      if (named || only(whole, el)) return whole;
    }
    return steps.join(" > ");
  };

  const clean = (file) => { try { file = decodeURIComponent(file); } catch {} return tidy(file.replace(/^https?:\/\/[^/]+\//, "").replace(/^\/?@fs\//, "").replace(/^webpack(-internal)?:\/\/\/?(\([^)]*\)\/)?/, "").replace(/^\.\//, "").replace(/[?#].*$/, ""), 200); };
  /** Which component drew it, and the file that's in, where the page's framework says so while it's being worked on. */
  const origin = (el) => {
    let component = "", file = "";
    try {
      for (let at = el; at && !file; at = at.parentElement) {
        if (at.__svelte_meta?.loc) file = clean(at.__svelte_meta.loc.file) + ":" + at.__svelte_meta.loc.line;
        const vue = at.__vueParentComponent;
        if (vue?.type?.__file) (file = clean(vue.type.__file)), (component = tidy(vue.type.name || vue.type.__name, 80));
        const key = Object.keys(at).find((k) => k.startsWith("__reactFiber$"));
        for (let f = key && at[key], n = 0; f && n < 60; f = f.return, n++) {
          const type = f.type?.render || f.type?.type || f.type;
          if (!component && typeof type === "function") component = tidy(type.displayName || type.name, 80);
          if (!file && f._debugSource?.fileName) file = clean(f._debugSource.fileName) + ":" + f._debugSource.lineNumber;
          // Newer React only keeps where it was made, in the code as the browser got it. So the file is right, but the line isn't.
          if (!file && f._debugStack?.stack) for (const [, url] of f._debugStack.stack.matchAll(/((?:https?|webpack(?:-internal)?):\/\/[^\s)]+?\.(?:[jt]sx?|mjs))[^\s)]*/g)) if (!/node_modules|\/@|react[-_.]|chunk-/.test(url)) { file = clean(url); break; }
          if (component && file) break;
        }
        if (key) break;
      }
    } catch {}
    return { component, file };
  };

  const KIND = { a: "Link", button: "Button", img: "Picture", svg: "Icon", input: "Field", textarea: "Field", select: "List", h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", p: "Text", span: "Text", label: "Label", li: "List item", ul: "List", ol: "List", nav: "Menu", header: "Header", footer: "Footer", table: "Table", td: "Cell", form: "Form", video: "Video", body: "The whole page", main: "Main part", section: "Section" };
  const nameOf = (el) => {
    const kind = KIND[el.localName] || (el.getAttribute("role") === "button" ? "Button" : "Box");
    const text = el.localName === "body" ? "" : tidy(el.getAttribute("aria-label") || el.innerText || el.alt || el.placeholder || el.value, 40);
    return { kind, text };
  };
  const describe = (el) => {
    const box = el.getBoundingClientRect();
    const tag = el.cloneNode(false).outerHTML.replace(/<\/[^>]*>$/, "");
    return { ...nameOf(el), selector: selector(el).slice(0, 400), html: tidy(tag, 400), ...origin(el), width: Math.round(box.width), height: Math.round(box.height), path: (location.pathname + location.search + location.hash).slice(0, 500) };
  };

  const pick = (x, y) => {
    let el = document.elementFromPoint(x, y);
    // An icon is one thing, whatever it's drawn with.
    while (el?.ownerSVGElement) el = el.ownerSVGElement;
    // The words on a button are the button.
    const holder = el?.localName !== "svg" && el?.localName !== "img" && el?.closest("button,a,[role=button]");
    if (holder && tidy(holder.innerText, 200) === tidy(el.innerText, 200)) el = holder;
    return el === document.documentElement ? document.body : el;
  };
  const frame = (el, label, solid) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    const box = document.createElement("div");
    box.style.cssText = `position:fixed;left:${left - 2}px;top:${top - 2}px;width:${width + 4}px;height:${height + 4}px;box-sizing:border-box;border:2px solid #1f5eff;border-radius:5px;${solid ? "" : "background:rgb(31 94 255/.1)"}`;
    const tag = document.createElement("div");
    tag.textContent = label;
    tag.style.cssText = `position:absolute;left:-2px;${top > 26 ? "bottom:100%;margin-bottom:3px" : "top:100%;margin-top:3px"};padding:2px 7px;border-radius:5px;background:#1f5eff;color:#fff;font:600 12px/16px system-ui,sans-serif;white-space:nowrap`;
    box.append(tag);
    layer.append(box);
  };
  const draw = () => {
    if (!layer) return;
    layer.replaceChildren();
    if (!on) return;
    marks.forEach((s, i) => { let el; try { el = document.querySelector(s); } catch {} if (el) frame(el, String(i + 1), true); });
    if (under?.isConnected) { const { kind, text } = nameOf(under); frame(under, kind + (text ? ' "' + text.slice(0, 24) + '"' : ""), false); }
  };
  const start = () => {
    if (!host) {
      host = document.createElement("div");
      host.popover = "manual";
      host.style.cssText = "all:initial;position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;background:none;pointer-events:none;overflow:visible";
      layer = host.attachShadow({ mode: "closed" });
      sheet = new CSSStyleSheet();
      sheet.replaceSync("*{cursor:crosshair!important}");
    }
    if (!host.isConnected) document.documentElement.append(host);
    try { host.showPopover(); } catch {}
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    clearInterval(timer);
    // The page can move under it by itself.
    timer = setInterval(draw, 250);
    draw();
  };
  const end = () => {
    clearInterval(timer);
    under = null;
    host?.remove();
    if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  };

  addEventListener("message", (e) => {
    if (e.source !== parent || e.data?.foresail !== "point") return;
    app = e.origin;
    marks = Array.isArray(e.data.marks) ? e.data.marks.map(String).slice(0, 20) : [];
    const was = on;
    on = !!e.data.on;
    if (on) start();
    else if (was) end();
  });
  const tell = (m) => parent.postMessage({ foresail: "point", ...m }, app);
  const eat = (e) => { if (on && e.isTrusted) (e.preventDefault(), e.stopImmediatePropagation()); };
  for (const name of ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "pointerup", "touchstart", "touchend"]) addEventListener(name, eat, { capture: true, passive: false });
  addEventListener("pointermove", (e) => { if (on) (e.stopImmediatePropagation(), (under = pick(e.clientX, e.clientY)), draw()); }, true);
  addEventListener("pointerdown", (e) => {
    if (!on || !e.isTrusted) return;
    eat(e);
    const el = e.button === 0 && pick(e.clientX, e.clientY);
    if (el) tell({ picked: describe(el) });
  }, true);
  document.addEventListener("pointerleave", () => { under = null; draw(); });
  addEventListener("scroll", () => on && draw(), true);
  addEventListener("keydown", (e) => { if (on && e.key === "Escape") (eat(e), tell({ done: true })); }, true);
})();
