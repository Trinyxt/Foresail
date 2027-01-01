import assert from "node:assert/strict";
import { after, test } from "node:test";
import { server } from "./app.mjs";

after(() => server.close());

test("writes big numbers short", async () => {
  const { count } = await server.ssrLoadModule("/src/lib/count.ts");
  assert.deepEqual([0, 999, 1000, 9_949, 12_400, 999_499, 999_500, 36_300_000, 999_949_999, 999_950_000, 1_024_800_000, 999_994_999_999, 999_995_000_000, 2_500_000_000_000].map(count),
    ["0", "999", "1.0k", "9.9k", "12k", "999k", "1.0M", "36.3M", "999.9M", "1.00B", "1.02B", "999.99B", "1.00T", "2.50T"]);
});
const { claudeResets, codexResets, resetsLeft } = await server.ssrLoadModule("/src/lib/usage.ts");

test("saved resets are counted from what each agent reports, and expired ones aren't", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const day = 86_400_000;
  const credit = (status, days) => ({ id: "x", status, expiresAt: days === null ? null : (now + days * day) / 1000 });
  const codex = (r) => resetsLeft(codexResets(r), now);
  for (const none of [undefined, null, {}, { availableCount: 0, credits: [] }, { availableCount: 0, credits: null }]) assert.deepEqual(codex(none), { left: 0, next: undefined });
  assert.deepEqual(codex({ availableCount: 2, credits: [credit("available", 9), credit("available", 3)] }), { left: 2, next: now + 3 * day });
  assert.deepEqual(codex({ availableCount: 3, credits: null }), { left: 3, next: undefined });
  assert.deepEqual(codex({ availableCount: 3, credits: [credit("available", 2)] }), { left: 3, next: now + 2 * day });
  assert.deepEqual(codex({ availableCount: 1, credits: [credit("redeemed", 5), credit("available", null)] }), { left: 1, next: undefined });
  assert.deepEqual(codex({ availableCount: 1, credits: [credit("available", -1)] }), { left: 0, next: undefined });

  const claude = (r) => resetsLeft(claudeResets(r), now);
  const grant = (more) => ({ id: "g", resets_left: 1, ends_at: "2026-12-30T12:00:00Z", ...more });
  for (const none of [undefined, null, {}, { eligible: false, grants: [grant()] }, { eligible: true }, { eligible: true, grants: [null, grant({ resets_left: 0 }), grant({ paused: true }), grant({ resets_left: "2" })] }]) assert.deepEqual(claude(none), { left: 0, next: undefined });
  assert.deepEqual(claude({ eligible: true, grants: [grant({ resets_left: 2 }), grant({ ends_at: null }), grant({ ends_at: "2026-12-01T00:00:00Z" })] }), { left: 3, next: now + 3 * day });
});
