import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { default_settings } from "../electron/settings/validate.ts";
import { attachment_limits } from "../shared/ipc/media.ts";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const listeners = new Map<string, Set<(payload: any) => void>>();
const sends: any[] = [];
let client: any;
let restore = () => {};
let stops: (() => void)[] = [];

const settle = () => new Promise((resolve) => setImmediate(resolve));
const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));
const meta = (streaming: boolean) => ({
  id: "c1", title: "", project_path: "", workspace: "", pinned: false, created_at: "2026-10-26T10:00:00.000Z", updated_at: "2026-10-26T10:00:00.000Z", message_count: 2, streaming,
});
const end = (status: string) => emit("turn:event", { type: "end", chat_id: "c1", message_id: "m1", status, error: null, seq: 5, at: 1 });
const queued = () => client.queue_of(client.composer_store.get(), "c1").map((entry: { id: string }) => entry.id);
const file = (id: string) => ({ id, kind: "file", name: `${id}.txt`, mime: "text/plain", size: 1 });

before(async () => {
  restore = install_dom({
    invoke: async (name, ...args) => {
      if (name === "turn:send") sends.push(args[0]);
      if (name === "chats:list") return [meta(true)];
      return undefined;
    },
    on: (name, listener) => {
      const group = listeners.get(name) ?? new Set();
      listeners.set(name, group.add(listener));
      return () => group.delete(listener);
    },
    send: () => {},
  }).restore;
  client = await bundle([
    'export { composer_store, edit_queued, init_composer } from "./src/state/composer.ts";',
    'export { init_chat_view, chat_view_store } from "./src/state/chat-view.ts";',
    'export { chats_store, init_chats } from "./src/state/chats.ts";',
    'export { settings_store } from "./src/state/settings.ts";',
    'export { empty_composer, enqueue, queue_of, draft_of, put_upload } from "./src/state/chat-drafts.ts";',
    'export { empty_chat_view } from "./src/state/chat-view-reduce.ts";',
  ], [stub_components("none", {})]);
  stops = [client.init_chats(), client.init_chat_view(), client.init_composer()];
  await settle();
});

beforeEach(async () => {
  await settle();
  sends.length = 0;
  client.settings_store.set({ ...default_settings(), secrets: { openrouter: false, tavily: false } });
  client.chat_view_store.set(client.empty_chat_view);
  client.chats_store.set({ status: "ready", list: [meta(true)] });
  const entry = (id: string) => ({ id, text: id, attachments: [], plan: false, steering: false });
  client.composer_store.set(client.enqueue(client.enqueue(client.empty_composer, "c1", entry("q1")), "c1", entry("q2")));
});

after(() => {
  stops.forEach((stop) => stop());
  restore();
});

test("the queue of a chat that left the view goes on once its streaming flag clears after the end event", async () => {
  end("done");
  await settle();
  assert.equal(sends.length, 0);
  emit("chats:changed", meta(false));
  await settle();
  assert.deepEqual(sends.map((send) => send.text), ["q1"]);
  assert.deepEqual(queued(), ["q2"]);
  emit("chats:changed", { ...meta(false), title: "renamed" });
  await settle();
  assert.equal(sends.length, 1);
});

test("a stopped or failed turn keeps the queue waiting when the flag clears", async () => {
  for (const status of ["stopped", "failed"]) {
    client.chats_store.set({ status: "ready", list: [meta(true)] });
    end("done");
    end(status);
    emit("chats:changed", meta(false));
    await settle();
    assert.equal(sends.length, 0);
    assert.deepEqual(queued(), ["q1", "q2"]);
  }
});

test("editing a queued message that would push the draft over the attachment limit keeps both and says so", () => {
  const files = Array.from({ length: attachment_limits.max_files }, (_, index) => file(`f${index}`));
  const entry = { id: "full", text: "with files", attachments: files, plan: false, steering: false };
  const upload = { key: "u", name: "own.txt", size: 1, image: false, status: "ready", attachment: file("own"), preview: null };
  client.composer_store.set(client.put_upload(client.enqueue(client.empty_composer, "c1", entry), "c1", upload));
  client.edit_queued("c1", "full");
  const state = client.composer_store.get();
  assert.deepEqual(queued(), ["full"]);
  assert.equal(client.draft_of(state, "c1").uploads.length, 1);
  assert.equal(state.errors.c1, `You can attach up to ${attachment_limits.max_files} files`);

  client.composer_store.set(client.enqueue(client.empty_composer, "c1", entry));
  client.edit_queued("c1", "full");
  assert.deepEqual(queued(), []);
  assert.equal(client.draft_of(client.composer_store.get(), "c1").uploads.length, attachment_limits.max_files);
  assert.equal(client.composer_store.get().errors.c1, undefined);
});
