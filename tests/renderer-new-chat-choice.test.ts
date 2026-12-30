import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { default_settings } from "../electron/settings/validate.ts";
import type { ChatMeta } from "../shared/chat.ts";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const project = "D:\\Projects\\demo";
const other = "D:\\Projects\\other";
const key = `new:${project}`;
const calls: { name: string; args: any[] }[] = [];
const listeners = new Map<string, Set<(payload: any) => void>>();
const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));
let created_event_is_late = false;
let release_create = () => {};
let settings: any;
let created = 0;
let client: any;
let restore = () => {};

const meta = (id: string, choice?: unknown): ChatMeta => ({
  id, title: "", project_path: project, workspace: "", pinned: false, created_at: "2026-10-26T10:00:00.000Z", updated_at: "2026-10-26T10:00:00.000Z",
  message_count: 0, streaming: false, ...(choice ? { choice: choice as ChatMeta["choice"] } : {}),
});

const invoke = async (name: string, ...args: any[]) => {
  calls.push({ name, args });
  if (name === "worktrees:create_chat") {
    created += 1;
    const id = `tree-${created}`;
    await new Promise<void>((resolve) => { release_create = resolve; });
    return meta(id);
  }
  if (name === "chats:update") {
    if (created_event_is_late) emit("chats:changed", meta(args[0]));
    return meta(args[0], args[1].choice);
  }
  if (name === "chats:list") return [meta("older")];
  if (name === "settings:update") {
    settings = { ...settings, ...args[0] };
    return settings;
  }
  if (name === "settings:get") return settings;
  return undefined;
};

const sent = () => calls.findLast((call) => call.name === "turn:send")?.args[0];

before(async () => {
  const on = (name: string, listener: (payload: any) => void) => {
    const group = listeners.get(name) ?? new Set();
    listeners.set(name, group.add(listener));
    return () => group.delete(listener);
  };
  restore = install_dom({ invoke, on, send: () => {} }).restore;
  client = await bundle([
    'export { composer_store, set_draft_text, submit } from "./src/state/composer.ts";',
    'export { empty_composer } from "./src/state/chat-drafts.ts";',
    'export { set_choice } from "./src/state/model-choice.ts";',
    'export { settings_store } from "./src/state/settings.ts";',
    'export { chats_store, init_chats } from "./src/state/chats.ts";',
    'export { ui_store, open_chat, open_scheduled, start_new_chat } from "./src/state/ui.ts";',
    'export { toggle_worktree, worktree_store } from "./src/state/worktree.ts";',
  ], [stub_components("none", {})]);
});

beforeEach(() => {
  calls.length = 0;
  settings = { ...default_settings(), model: "openai/astra", effort: "high", major: false, secrets: { openrouter: false, tavily: false } };
  client.settings_store.set(settings);
  client.composer_store.set(client.empty_composer);
  client.worktree_store.update((state: object) => ({ ...state, choices: {} }));
  client.chats_store.set({ status: "ready", list: [meta("older")] });
  client.start_new_chat(project);
  client.ui_store.update((state: object) => ({ ...state, new_chat_tier: "fast" }));
  client.toggle_worktree(key);
  client.set_draft_text(key, "fix the login");
});

after(() => restore());

test("a new chat keeps the model, effort and tier it was sent with and stays behind a newer draft", async () => {
  const sending = client.submit(null, project);
  client.start_new_chat(other);
  await client.set_choice(null, { model: "openai/luna", effort: "low", pro: false });
  release_create();
  await sending;
  assert.deepEqual([sent().chat_id, sent().model, sent().effort, sent().tier], [`tree-${created}`, "openai/astra", "high", "fast"]);
  assert.equal(client.ui_store.get().active_chat_id, null);
  assert.equal(client.ui_store.get().project_path, other);
  assert.deepEqual([client.settings_store.get().model, client.settings_store.get().effort], ["openai/luna", "low"]);
});

test("the first message keeps Pro and the tier when the event of the new chat arrives only while its choice is saved", async (t) => {
  t.after(client.init_chats());
  t.after(() => { created_event_is_late = false; });
  created_event_is_late = true;
  client.ui_store.update((state: object) => ({ ...state, new_chat_pro: true }));
  const sending = client.submit(null, project);
  release_create();
  await sending;
  const id = `tree-${created}`;
  assert.deepEqual(calls.find((call) => call.name === "chats:update")?.args, [id, { choice: { model: "openai/astra", effort: "high", pro: true, tier: "fast" } }]);
  assert.equal(client.chats_store.get().list.find((chat: ChatMeta) => chat.id === id).choice, undefined);
  assert.deepEqual([sent().chat_id, sent().model, sent().effort, sent().pro, sent().tier], [id, "openai/astra", "high", true, "fast"]);

  emit("chats:changed", meta(id, { model: "openai/luna", effort: "low", pro: false }));
  client.set_draft_text(id, "and the logout");
  await client.submit(id, project);
  assert.deepEqual([sent().chat_id, sent().model, sent().effort, sent().pro, sent().tier], [id, "openai/luna", "low", false, undefined]);
});

test("a finished creation does not leave another chat or the scheduled tasks page", async () => {
  const sending = client.submit(null, project);
  client.open_chat("older", project);
  release_create();
  await sending;
  assert.equal(client.ui_store.get().active_chat_id, "older");
  assert.equal(sent().model, "openai/astra");

  client.start_new_chat(project);
  client.toggle_worktree(key);
  client.set_draft_text(key, "again");
  const second = client.submit(null, project);
  client.open_scheduled();
  release_create();
  await second;
  assert.equal(client.ui_store.get().scheduled_open, true);
  assert.equal(client.ui_store.get().active_chat_id, null);
});

test("a finished creation opens the chat while its draft is still on screen and resets the tier for the next one", async () => {
  const sending = client.submit(null, project);
  release_create();
  await sending;
  assert.equal(client.ui_store.get().active_chat_id, `tree-${created}`);
  assert.equal(sent().tier, "fast");
  client.start_new_chat(project);
  assert.equal(client.ui_store.get().new_chat_tier, null);
});
