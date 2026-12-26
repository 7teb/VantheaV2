import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { AssistantMessage, AutoResume } from "../shared/chat.ts";
import { assistant_message, user_message } from "./fixtures/legacy/harness.ts";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};
let invoked: unknown[][] = [];

before(async () => {
  const dom = install_dom({
    invoke: async (...args: unknown[]) => {
      invoked.push(args);
    },
    on: () => () => {},
    send: () => {},
  });
  restore = dom.restore;
  Object.assign((globalThis as unknown as { window: object }).window, { setInterval: () => 0, clearInterval: () => undefined });
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { chats_store } from "./src/state/chats.ts";',
      'export { TurnOutcome } from "./src/features/chat/TurnStatus.tsx";',
      'export { UserMessage } from "./src/features/chat/UserMessage.tsx";',
    ],
    [stub_components("UserMessage.tsx", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
});

beforeEach(() => {
  invoked = [];
  client.flushSync(() => root?.unmount());
  root = client.createRoot(container);
});

after(() => {
  client.flushSync(() => root.unmount());
  restore();
});

const in_hours = (hours: number) => {
  const at = new Date(Date.now() + hours * 3_600_000);
  return at.toISOString();
};

const limited = (resets_at?: string): AssistantMessage => ({ ...assistant_message("a1", "half done", "failed"), error: { kind: "claude_limit", message: "", ...(resets_at ? { resets_at } : {}) } });

const show = (message: AssistantMessage, pending?: AutoResume, can_resume = true): { text: string; buttons: string[] } => {
  client.chats_store.set({ status: "ready", list: [{ id: "chat-1", ...(pending ? { auto_resume: pending } : {}) }] });
  client.flushSync(() => root.render(client.createElement(client.TurnOutcome, { chat_id: "chat-1", message, has_content: true, can_continue: true, can_resume })));
  return { text: container.textContent, buttons: container.matching((element) => element.tagName === "BUTTON").map((element) => element.textContent) };
};

const press = (label: string) => {
  const button = container.matching((element) => element.tagName === "BUTTON" && element.textContent === label)[0];
  assert.ok(button, label);
  const props_key = Object.keys(button).find((key) => key.startsWith("__reactProps$"));
  assert.ok(props_key);
  client.flushSync(() => (button as unknown as Record<string, { onClick: () => void }>)[props_key].onClick());
};

test("the limit card shows when the chat goes on and cancels it", () => {
  const card = show(limited(in_hours(1)), { message_id: "a1", at: in_hours(1) });
  assert.match(card.text, /Claude plan usage limit reached\.Continues automatically · .*\d\d:\d\d/);
  assert.deepEqual(card.buttons, ["Cancel"]);
  press("Cancel");
  assert.deepEqual(invoked, [["turn:auto_resume", "chat-1", "a1", false]]);
});

test("without a pending resume the card offers it while the reset lies ahead", () => {
  const card = show(limited(in_hours(1)));
  assert.equal(card.buttons.length, 1);
  assert.match(card.buttons[0], /^Continue automatically · .*\d\d:\d\d$/);
  press(card.buttons[0]);
  assert.deepEqual(invoked, [["turn:auto_resume", "chat-1", "a1", true]]);
});

test("an older turn, a passed reset and a pending resume of another turn show no action", () => {
  assert.deepEqual(show(limited(in_hours(1)), undefined, false).buttons, []);
  assert.deepEqual(show(limited(in_hours(-1))).buttons, []);
  assert.deepEqual(show(limited(), { message_id: "a0", at: in_hours(1) }).buttons, []);
});

test("the message the app sent shows as a normal message of the user", () => {
  const message = { ...user_message("u2", "The limit has reset now, please continue where you stopped."), origin: "auto_resume" };
  client.flushSync(() => root.render(client.createElement(client.UserMessage, { chat_id: "chat-1", message, busy: false })));
  assert.deepEqual(container.matching((element) => element.className.startsWith("user-bubble")).map((element) => element.textContent), [message.text]);
});
