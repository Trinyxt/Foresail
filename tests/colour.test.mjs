import assert from "node:assert/strict";
import { after, test } from "node:test";
import { server } from "./app.mjs";

after(() => server.close());
const { contrast, readHex, toHex, toHsv } = await server.ssrLoadModule("/src/lib/colour.ts");
const { WIRE_COLORS } = await server.ssrLoadModule("/src/lib/types.ts");

test("colours survive being mixed, and typed ones are read however they're written", () => {
  for (const hex of [...WIRE_COLORS, "#000000", "#ffffff", "#808080", "#ff0000", "#00ff00", "#0000ff", "#ff00ff", "#123456"]) assert.equal(toHex(toHsv(hex)), hex);
  assert.deepEqual(["#F0561D", " 1f5eff ", "#abc", "0f0", "#ab", "#12345", "red", "#12345g", ""].map(readHex), ["#f0561d", "#1f5eff", "#aabbcc", "#00ff00", null, null, null, null, null]);
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(contrast("#1d2224", "#1d2224"), 1);
});
