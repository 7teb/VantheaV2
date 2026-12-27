import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { bundle, install_dom, quiet_vx, stub_components, type FakeElement } from "./dom-kit.ts";
import { assistant_message, user_message } from "./fixtures/legacy/harness.ts";

const nothing = (name: string) => `export const ${name} = () => null;`;

const stubs: Record<string, string> = {
  ComposerMedia: nothing("ComposerMedia"),
  ContextRing: nothing("ContextRing"),
  DraftChips: nothing("DraftChips"),
  ModelPicker: nothing("ModelPicker"),
  ModePicker: nothing("ModePicker"),
  PlusMenu: nothing("PlusMenu"),
  SlashMenu: `${nothing("SlashMenu")} export const slash_option_id = (base, id) => base + "-" + id;`,
};

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

const act = (work: () => void) => client.flushSync(work);

const props = (element: FakeElement): any => (element as any)[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!];

const by_class = (name: string) => container.matching((element) => element.className.split(" ").includes(name));

const shown = () => by_class("composer-suggestion-text")[0]?.textContent ?? null;

const draft = () => client.draft_of(client.composer_store.get(), "c1").text;

const tab = (over = {}) => {
  let prevented = false;
  act(() => props(by_class("composer-input")[0]).onKeyDown({ key: "Tab", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, nativeEvent: {}, currentTarget: {}, preventDefault: () => (prevented = true), ...over }));
  return prevented;
};

const open_chat = (messages: unknown[]) => act(() => client.chat_view_store.set({ entries: { c1: { status: "ready", chat: { id: "c1", messages, streaming: false }, context: null } }, recent: ["c1"] }));

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { Composer } from "./src/features/composer/Composer.tsx";',
      'export { composer_store, set_draft_text } from "./src/state/composer.ts";',
      'export { chat_view_store } from "./src/state/chat-view.ts";',
      'export { chats_store } from "./src/state/chats.ts";',
      'export { draft_of } from "./src/state/chat-drafts.ts";',
    ],
    [stub_components("Composer.tsx", stubs)],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
  act(() => root.render(client.createElement(client.Composer, { chat_id: "c1", project_path: "D:\\p", draft_key: "c1", placement: "docked" })));
});

after(() => {
  root?.unmount();
  restore();
});

beforeEach(() => {
  act(() => client.set_draft_text("c1", ""));
  open_chat([user_message("u1", "review it"), assistant_message("a1", "two bugs", "done")]);
  act(() => client.chats_store.set({ status: "ready", list: [{ id: "c1", suggestion: { message_id: "a1", text: "Fix both bugs." } }] }));
});

test("Tab puts the suggestion into the empty input as an editable draft and uses it up", () => {
  assert.equal(shown(), "Fix both bugs.");
  assert.equal(by_class("composer-suggestion-key").length, 1);
  assert.equal(tab(), true);
  assert.equal(draft(), "Fix both bugs.");
  assert.equal(shown(), null);
  act(() => client.set_draft_text("c1", ""));
  assert.equal(shown(), null);
});

test("Shift+Tab, a typed message and an empty input without a suggestion leave Tab alone", () => {
  assert.equal(tab({ shiftKey: true }), false);
  act(() => client.set_draft_text("c1", "my own"));
  assert.equal(shown(), null);
  assert.equal(tab(), false);
  assert.equal(draft(), "my own");
  act(() => client.set_draft_text("c1", ""));
  act(() => client.chats_store.set({ status: "ready", list: [{ id: "c1" }] }));
  assert.equal(tab(), false);
});

test("the hint goes away once a suggestion was accepted, the suggestion itself does not", () => {
  assert.equal(shown(), "Fix both bugs.");
  assert.equal(by_class("composer-suggestion-key").length, 0);
  assert.equal(tab(), true);
});

test("a suggestion for an older answer is not shown", () => {
  open_chat([user_message("u1", "review it"), assistant_message("a1", "two bugs", "done"), user_message("u2", "no"), assistant_message("a2", "ok", "done")]);
  assert.equal(shown(), null);
});
