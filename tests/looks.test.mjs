import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { server } from "./app.mjs";

after(() => server.close());
const { LOOKS, lookOf } = await server.ssrLoadModule("/src/lib/looks.ts");
const { WIRE_COLORS } = await server.ssrLoadModule("/src/lib/types.ts");
const css = readFileSync("src/index.css", "utf8");

const block = (selector) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? null : Object.fromEntries([...css.slice(at, css.indexOf("}", at)).matchAll(/--([\w-]+): (#\w{6});/g)].map((m) => [m[1], m[2]]));
};
const base = { light: block(':root, [data-theme="light"]'), dark: block('[data-theme="dark"]') };
const colours = (side, { id }, i) => ({ ...base[side], ...(i ? block(`[data-look="${id}"]`) : {}) });
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const light = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** One colour laid thinly over another, as changed lines are. */
const over = (top, under, share) => rgb(top).map((v, i) => v * share + rgb(under)[i] * (1 - share));

test("every look can be read, and keeps the wires as visible as the usual ones", () => {
  const wires = (c) => WIRE_COLORS.map((w) => contrast(rgb(w), rgb(c.ground)));
  for (const side of ["light", "dark"]) {
    const usual = Math.min(...wires(colours(side, LOOKS[side][0], 0)));
    LOOKS[side].forEach((look, i) => {
      if (i) assert.ok(block(`[data-look="${look.id}"]`), `${look.id} has no colours`);
      const c = colours(side, look, i);
      const least = (what, value, most) => assert.ok(value >= most, `${look.name}: ${what} is ${value.toFixed(2)}, and should be ${most.toFixed(2)}`);
      for (const back of ["ground", "raised", "sunk"]) {
        least(`text on ${back}`, contrast(rgb(c.ink), rgb(c[back])), 7);
        least(`quiet text on ${back}`, contrast(rgb(c.soft), rgb(c[back])), 4.5);
        least(`red on ${back}`, contrast(rgb(c.cut), rgb(c[back])), 4.5);
      }
      least("green", contrast(rgb(c.add), rgb(c.raised)), 4.5);
      for (const tone of ["add", "cut"]) least(`text on ${tone}`, contrast(rgb(c.ink), over(c[tone], c.raised, 0.12)), 7);
      least("the faintest wire", Math.min(...wires(c)), usual * 0.93);
    });
  }
  assert.deepEqual([lookOf("dark", "black"), lookOf("dark", "mist"), lookOf("light", undefined)], ["black", "slate", "mist"]);
});
