import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const listeners = new Map<string, (payload: any) => void>();
let reply = (_value: unknown) => {};
let client: any;
let restore = () => {};
let stop = () => {};

const meta = (patch: object = {}) => ({
  id: "c1", title: "Old", project_path: "", workspace: "", pinned: false, created_at: "2026-10-26T10:00:00.000Z", updated_at: "2026-10-26T10:00:00.000Z", message_count: 2, streaming: true, ...patch,
});

before(async () => {
  restore = install_dom({
    invoke: async (name) => (name === "chats:update" ? new Promise((resolve) => { reply = resolve; }) : [meta()]),
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    send: () => {},
  }).restore;
  client = await bundle(['export * from "./src/state/chats.ts";'], [stub_components("none", {})]);
  stop = client.init_chats();
});

beforeEach(async () => {
  await new Promise((resolve) => setImmediate(resolve));
  client.chats_store.set({ status: "ready", list: [meta()] });
});

after(() => {
  stop();
  restore();
});

test("the reply of a change does not overwrite a newer event of that chat", async () => {
  const renaming = client.rename_chat("c1", "New");
  listeners.get("chats:changed")?.(meta({ title: "New" }));
  listeners.get("chats:changed")?.(meta({ title: "New", streaming: false }));
  reply(meta({ title: "New" }));
  await renaming;
  assert.deepEqual(client.chats_store.get().list, [meta({ title: "New", streaming: false })]);
});

test("the reply of a change does not bring back a chat that was removed meanwhile", async () => {
  const pinning = client.set_chat_pinned("c1", true);
  listeners.get("chats:removed")?.({ chat_id: "c1" });
  reply(meta({ pinned: true }));
  await pinning;
  assert.deepEqual(client.chats_store.get().list, []);
});

test("a reply without a newer event of that chat is applied", async () => {
  const pinning = client.set_chat_pinned("c1", true);
  listeners.get("chats:changed")?.(meta({ id: "c2" }));
  reply(meta({ pinned: true }));
  await pinning;
  assert.equal(client.chats_store.get().list.find((chat: { id: string }) => chat.id === "c1").pinned, true);
});
