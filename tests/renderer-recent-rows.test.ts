import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { AssistantMessage, Message, UserMessage } from "../shared/chat.ts";
import { bundle, install_dom, quiet_vx, stub_components, type FakeElement } from "./dom-kit.ts";

type Watcher = { near: () => void; stopped: boolean };

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};
let watchers: Watcher[] = [];

const at = "2026-12-26T08:00:00.000Z";

const asked = (id: string): UserMessage => ({ id, role: "user", text: id, attachments: [], origin: "user", created_at: at });

const answer = (id: string): AssistantMessage => ({
  id, role: "assistant", model: "v/m", effort: "", mode: "auto", plan: false, created_at: at, ended_at: at, status: "done",
  steps: [{ id: `${id}_t`, round: 1, kind: "text", text: id }], reasoning_details: [], retry: null, error: null, context: null, last_seq: 1,
});

const chat_of = (turns: number): Message[] => Array.from({ length: turns }, (_, index) => [asked(`u${index}`), answer(`a${index}`)]).flat();

const show = (messages: Message[]) => client.flushSync(() => root.render(client.createElement(client.MessageList, { chat_id: "c1", chat: { messages, summary: null } })));

const column = () => container.matching((element) => element.className === "chat-column")[0] as FakeElement;

const shown = () => column().childNodes.map((node) => node.textContent).filter(Boolean);

const scroll_near_top = () => client.flushSync(() => watchers.filter((watcher) => !watcher.stopped).forEach((watcher) => watcher.near()));

before(async () => {
  const dom = install_dom(quiet_vx);
  restore = dom.restore;
  class NearTop {
    watcher: Watcher;
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      this.watcher = { near: () => callback([{ isIntersecting: true }]), stopped: false };
    }
    observe() {
      watchers.push(this.watcher);
    }
    unobserve() {}
    disconnect() {
      this.watcher.stopped = true;
    }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: NearTop });
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { MessageList } from "./src/features/chat/MessageList.tsx";',
      'export { prepare_select_all } from "./src/features/shell/select-all.ts";',
    ],
    [
      stub_components("MessageList.tsx", {
        UserMessage: 'import { createElement } from "react"; export const UserMessage = ({ message }) => createElement("p", null, message.id);',
        AssistantMessage: 'import { createElement } from "react"; export const AssistantMessage = ({ messages }) => createElement("p", null, messages[0].id);',
      }),
    ],
  );
});

beforeEach(async () => {
  root?.unmount();
  watchers = [];
  container = (globalThis as any).document.createElement("div");
  (globalThis as any).document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  restore();
});

test("a long chat opens with its newest entries and gets the older ones while scrolling up, none missing or twice", () => {
  const messages = chat_of(100);
  show(messages);
  assert.equal(shown().length, 48);
  assert.equal(shown().at(-1), "a99");
  scroll_near_top();
  assert.equal(shown().length, 96);
  for (let step = 0; step < 5; step += 1) {
    scroll_near_top();
  }
  assert.deepEqual(shown(), messages.map((message) => message.id));
  assert.ok(watchers.every((watcher) => watcher.stopped));
});

test("select all brings in the whole chat first", () => {
  const messages = chat_of(100);
  show(messages);
  client.prepare_select_all(column());
  assert.deepEqual(shown(), messages.map((message) => message.id));
});

test("new entries push nothing out that is on screen, and cutting the chat back fills up from the older ones", () => {
  show(chat_of(100));
  show(chat_of(103));
  assert.equal(shown()[0], "u76");
  assert.equal(shown().length, 54);
  show(chat_of(40));
  assert.equal(shown()[0], "u16");
  assert.equal(shown().at(-1), "a39");
  show(chat_of(41));
  assert.equal(shown()[0], "u16");
});

test("a short chat is shown whole and watches nothing", () => {
  show(chat_of(10));
  assert.equal(shown().length, 20);
  assert.equal(watchers.length, 0);
});
