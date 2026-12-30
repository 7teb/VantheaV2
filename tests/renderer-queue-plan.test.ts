import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { AssistantMessage, Chat } from "../shared/chat.ts";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

const calls: { name: string; args: any[] }[] = [];
let client: any;
let dom: ReturnType<typeof install_dom>;
let root: any;

const assistant = (plan: boolean, status: AssistantMessage["status"]): AssistantMessage => ({
  id: "m1", role: "assistant", model: "m", effort: "", mode: "auto", plan, created_at: "2026-12-30T00:00:00.000Z",
  ended_at: null, status, steps: [], reasoning_details: [], retry: null, error: null, context: null, last_seq: 0,
});

const show_chat = (plan: boolean, status: AssistantMessage["status"] = "streaming") => {
  const chat: Chat = {
    id: "c1", title: "Fixture", project_path: "", workspace: "", pinned: false, created_at: "2026-12-30T00:00:00.000Z",
    updated_at: "2026-12-30T00:00:00.000Z", message_count: 1, streaming: status === "streaming", summary: null, messages: [assistant(plan, status)], questions: {},
  };
  client.chat_view_store.set(client.finish_load(client.begin_load(client.empty_chat_view, "c1"), "c1", chat));
};

const queue = (): { id: string; text: string; plan: boolean; steering: boolean; after_compaction?: boolean }[] => client.queue_of(client.composer_store.get(), "c1");

const labels = (busy: boolean): string[] => {
  client.flushSync(() => root.render(client.createElement(client.QueueMenu, { chat_id: "c1", busy, open: true, trigger: { current: null }, on_close: () => {} })));
  return dom.document.body.matching((element) => element.className === "steer-button").map((element) => element.textContent);
};

before(async () => {
  dom = install_dom({
    invoke: async (name, ...args) => {
      calls.push({ name, args });
      return name === "turn:steer" ? "m1" : undefined;
    },
    on: () => () => {},
    send: () => {},
  });
  client = await bundle([
    'export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";',
    'export { QueueMenu } from "./src/features/composer/QueueMenu.tsx";',
    'export { composer_store, set_draft_text, steer_queued, submit, toggle_plan } from "./src/state/composer.ts";',
    'export { chat_view_store } from "./src/state/chat-view.ts";',
    'export { empty_composer, queue_of } from "./src/state/chat-drafts.ts";',
    'export { empty_chat_view, begin_load, finish_load } from "./src/state/chat-view-reduce.ts";',
  ], [stub_components("QueueMenu.tsx", {
    Button: 'import { createElement } from "react"; export const IconButton = ({ label }) => createElement("button", { "aria-label": label });',
    ComposerPopover: 'import { createElement } from "react"; export const ComposerPopover = ({ open, children }) => open ? createElement("div", {}, children) : null;',
  })]);
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

beforeEach(async () => {
  calls.length = 0;
  client.composer_store.set(client.empty_composer);
  show_chat(false);
  client.set_draft_text("c1", "also rename the file");
  await client.submit("c1", "");
  client.toggle_plan("c1");
  client.set_draft_text("c1", "Refactor the parser");
  await client.submit("c1", "");
  assert.deepEqual(queue().map((entry) => [entry.text, entry.plan]), [["also rename the file", false], ["Refactor the parser", true]]);
});

after(() => {
  root.unmount();
  dom.restore();
});

test("a queued plan message is not handed to a running turn that may edit files", async () => {
  assert.deepEqual(labels(true), ["Steer"]);
  const [normal, planned] = queue();
  await client.steer_queued("c1", planned.id);
  assert.deepEqual(calls.filter((call) => call.name === "turn:steer"), []);
  assert.deepEqual(queue()[1], planned);
  await client.steer_queued("c1", normal.id);
  assert.deepEqual(calls.filter((call) => call.name === "turn:steer").map((call) => call.args[1]), ["also rename the file"]);
});

test("a queued plan message still steers a turn that is itself in plan mode, and Send stays once no turn runs", async () => {
  show_chat(true);
  assert.deepEqual(labels(true), ["Steer", "Steer"]);
  await client.steer_queued("c1", queue()[1].id);
  assert.deepEqual(calls.filter((call) => call.name === "turn:steer").map((call) => call.args[1]), ["Refactor the parser"]);
  assert.equal(queue()[1].steering, true);
  client.composer_store.update((state: any) => ({ ...state, queues: { c1: queue().map((entry) => ({ ...entry, steering: false })) } }));
  show_chat(false, "done");
  assert.deepEqual(labels(false), ["Send", "Send"]);
});

test("during a manual compaction a queued plan message can still be marked to send afterwards in plan mode", async () => {
  client.composer_store.update((state: any) => ({ ...state, compacting: { c1: true } }));
  assert.deepEqual(labels(true), ["Steer", "Steer"]);
  await client.steer_queued("c1", queue()[1].id);
  assert.deepEqual(calls.filter((call) => call.name === "turn:steer"), []);
  assert.deepEqual([queue()[1].plan, queue()[1].after_compaction], [true, true]);
});
