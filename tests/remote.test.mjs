import assert from "node:assert/strict";
import test, { after } from "node:test";

process.env.VITE_RELAY = "http://relay.test";

/** Stands in for the relay: whatever the PC sends goes to `toPhone`. */
const relay = { pc: null, toPhone: [], dropped: [] };
globalThis.WebSocket = class {
  static OPEN = 1;
  readyState = 0;
  constructor(url, protocols) {
    Object.assign(this, { url, protocols });
    relay.pc = this;
    setTimeout(() => ((this.readyState = 1), this.onopen()));
  }
  send(data) {
    if (typeof data === "string") relay.dropped.push(data);
    else relay.toPhone.push([data[0], data.slice(1)]);
  }
  close() { this.readyState = 3; }
};

const { server, store, rust, chat, fresh, until, sleep, claudeSays } = await import("./app.mjs");
const [remote, wire] = await Promise.all(["remote", "wire"].map((f) => server.ssrLoadModule(`/src/lib/${f}.ts`)));
after(() => server.close());
await remote.connectRemote();
await remote.setRemote(true);
await until(() => remote.useRemote.getState().state === "connected");

const fromPhone = (slot, bytes) => relay.pc.onmessage({ data: Uint8Array.from([slot, ...bytes]).buffer });
const code = () => (remote.startInvite(), wire.readLink(remote.useRemote.getState().invite.link));
const answer = async (slot) => {
  await until(() => relay.toPhone.some(([s]) => s === slot));
  return relay.toPhone.splice(relay.toPhone.findIndex(([s]) => s === slot), 1)[0][1];
};
/** Says hello as a phone. */
async function join(slot, phone, known, name = "Phone") {
  const hello = await wire.phoneHello(phone, known);
  relay.pc.onmessage({ data: `came ${slot}` });
  fromPhone(slot, hello.send);
  const { key, channel } = await hello.finish(await answer(slot));
  const say = async (m) => fromPhone(slot, await channel.lock(m));
  const heard = [];
  const hear = async (what) => {
    for (;;) {
      heard.push(await channel.unlock(await answer(slot)));
      if (what(heard.at(-1))) return heard.at(-1);
    }
  };
  await say({ t: "hi", name });
  return { key, say, hear };
}
const refused = async (slot, phone, known) => {
  relay.dropped = [];
  relay.pc.onmessage({ data: `came ${slot}` });
  fromPhone(slot, (await wire.phoneHello(phone, known)).send);
  await until(() => relay.dropped.includes(`drop ${slot}`));
  assert.equal(relay.toPhone.length, 0);
};

test("a phone pairs once, talks to a chat and can be removed", async () => {
  fresh({ mode: "ask", items: [{ id: "k", kind: "thinking", text: "private thoughts" }] });
  rust.agent = ({ say, exit }) => (claudeSays(say, "Hello phone"), exit());
  const invite = code();
  await refused(3, invite.phone, { invite: wire.random(32) });
  const phone = await join(1, invite.phone, { invite: invite.key }, "iPhone");
  const list = await phone.hear((m) => m.t === "list");
  assert.deepEqual(list.chats.map((c) => c.id), ["c"]);
  assert.ok(!JSON.stringify(list).includes("C:/p"), "where files are stays on the PC");
  assert.equal(remote.useRemote.getState().invite, null);
  assert.ok(rust.calls.some(([n, a]) => n === "remote_save" && a.secret.includes("iPhone")));

  await phone.say({ t: "open", id: "c" });
  const opened = await phone.hear((m) => m.t === "chat");
  assert.ok(!JSON.stringify(opened).includes("private"));
  await phone.say({ t: "send", n: "1", id: "c", text: "Hi" });
  await phone.say({ t: "send", n: "1", id: "c", text: "Hi" });
  await until(() => chat("c").items.some((i) => i.kind === "end"));
  assert.equal(chat("c").items.filter((i) => i.kind === "user").length, 1, "asking twice sends once");
  await phone.hear((m) => m.t === "chat" && m.set.some((i) => i.text === "Hello phone"));

  await phone.say({ t: "send", n: "2", id: "c", text: "!rm everything" });
  assert.match((await phone.hear((m) => m.n === "2")).error, /only work on the PC/);
  assert.ok(!rust.calls.some(([n]) => n === "shell_command"));

  await refused(2, invite.phone, { invite: invite.key });
  const back = await join(4, invite.phone, { key: phone.key });
  await back.hear((m) => m.t === "list");
  relay.dropped = [];
  await remote.removePhone(invite.phone);
  assert.deepEqual(relay.dropped.sort(), ["drop 1", "drop 4"]);
  await refused(1, invite.phone, { key: phone.key });
});

test("a repeated or changed message ends the connection", async () => {
  const invite = code();
  const hello = await wire.phoneHello(invite.phone, { invite: invite.key });
  relay.pc.onmessage({ data: "came 1" });
  fromPhone(1, hello.send);
  const { channel } = await hello.finish(await answer(1));
  const hi = await channel.lock({ t: "hi", name: "Phone" });
  relay.dropped = [];
  fromPhone(1, hi);
  fromPhone(1, hi);
  await until(() => relay.dropped.includes("drop 1"));
  await remote.removePhone(invite.phone);
  relay.toPhone = [];
});

test("a code stops working when it's put away", async () => {
  const invite = code();
  remote.endInvite();
  await refused(1, invite.phone, { invite: invite.key });
  await remote.setRemote(false);
  await sleep(20);
  assert.equal(remote.useRemote.getState().state, "off");
});
