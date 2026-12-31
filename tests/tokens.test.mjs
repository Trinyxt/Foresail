// The tokens a chat has used, while an agent works and after it's cut off.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chat, fresh, runner, rust, server, sleep, until } from "./app.mjs";

after(() => server.close());
const used = () => Object.values(chat("c").used ?? {}).map((t) => [t.fresh, t.reused, t.written])[0];
const idle = () => chat("c").status === "idle";
const end = () => chat("c").items.findLast((i) => i.kind === "end").tokens;
const usage = (fresh, reused, written) => ({ input_tokens: fresh, cache_read_input_tokens: reused, output_tokens: written });
/** One reply, from a server that says what it took at the start, at the end, or both. */
function reply(say, id, first, last) {
  say({ type: "stream_event", event: { type: "message_start", message: { id, usage: first } } });
  say({ type: "assistant", uuid: id, message: { id, model: "m", usage: first, content: [{ type: "text", text: id }] } });
  say({ type: "stream_event", event: { type: "message_delta", usage: last } });
}
async function works() {
  const it = {};
  fresh();
  rust.agent = (o) => {
    Object.assign(it, o);
    o.say({ type: "system", subtype: "init", session_id: "s1" });
  };
  runner.send("c", "Start");
  await until(() => it.say);
  return it;
}

test("the count goes up with each reply, and a stopped turn keeps it", async () => {
  const { say } = await works();
  reply(say, "a", usage(0, 0, 0), usage(100, 20, 5));
  await until(() => used()?.[0] === 100);
  assert.deepEqual(used(), [100, 20, 5]);
  reply(say, "b", usage(0, 0, 0), usage(10, 120, 7));
  await until(() => used()[0] === 110);
  runner.stop("c");
  await until(idle);
  assert.deepEqual([used(), end()], [[110, 140, 12], { fresh: 110, reused: 140, written: 12 }]);
});

test("the total at the end isn't added to what was counted on the way", async () => {
  const { say, exit } = await works();
  // Says the first two at the start, and only what it wrote at the end.
  reply(say, "a", usage(100, 20, 1), { output_tokens: 5 });
  await until(() => used()?.[2] === 5);
  assert.deepEqual(used(), [100, 20, 5]);
  say({ type: "result", subtype: "success", result: "a", usage: usage(100, 20, 6), modelUsage: { m: { contextWindow: 1000 } } });
  exit();
  await until(idle);
  await sleep(20);
  assert.deepEqual([used(), end()], [[100, 20, 6], { fresh: 100, reused: 20, written: 6 }]);
  assert.deepEqual(Object.values(chat("c").filled), [{ size: 120, room: 1000 }]);
});
