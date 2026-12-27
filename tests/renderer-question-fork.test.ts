import assert from "node:assert/strict";
import { test } from "node:test";
import { bundle, FakeElement, install_dom, stub_components } from "./dom-kit.ts";

test("cached forks with identical question IDs keep their own text, navigation and pending choices", async (t) => {
  const calls: unknown[][] = [];
  const dom = install_dom({ invoke: async (...args) => { calls.push(args); }, on: () => () => {}, send: () => {} });
  const closest = FakeElement.prototype.closest;
  t.mock.method(FakeElement.prototype, "closest", function (this: FakeElement, selector: string) {
    if (selector === ".composer-slot") return this.parentNode;
    return closest.call(this, selector);
  });
  const client = await bundle([
    'export { createElement } from "react";',
    'export { flushSync } from "react-dom";',
    'export { createRoot } from "react-dom/client";',
    'export { ComposerSlot } from "./src/features/composer/ComposerSlot.tsx";',
    'export { chat_view_store } from "./src/state/chat-view.ts";',
  ], [stub_components("ComposerSlot.tsx", {
    AgentApprovals: "export const AgentApprovals = () => null;",
    Composer: "export const Composer = () => null;",
    ContextPanel: "export const ContextPanel = () => null;",
    MemoriesPanel: "export const MemoriesPanel = () => null;",
  })]);
  const root = client.createRoot(dom.document.body);
  t.after(() => {
    root.unmount();
    dom.restore();
  });
  const questions = [{ title: "Which label?", options: [] }, { title: "Which color?", options: ["blue", "green"] }];
  const step = { kind: "tool", name: "ask_user", status: "done", call_id: "call", view: { kind: "questions", questions } };
  const chat = { id: "original", questions: {}, messages: [{ id: "msg", role: "assistant", status: "done", steps: [step] }] };
  const fork = { ...structuredClone(chat), id: "fork" };
  client.chat_view_store.set({ recent: [chat.id, fork.id], entries: { original: { status: "ready", chat }, fork: { status: "ready", chat: fork } } });
  const show = (chat_id: string) => client.flushSync(() => root.render(client.createElement(client.ComposerSlot, { chat_id, project_path: "", placement: "docked" })));
  const props = (name: string, index = 0) => {
    const element = dom.document.body.matching((item) => item.className.split(" ").includes(name))[index];
    const key = Object.keys(element).find((field) => field.startsWith("__reactProps$"));
    assert.ok(key);
    return Reflect.get(element, key);
  };
  const type_text = (value: string) => client.flushSync(() => props("question-other-input").onChange({ target: { value } }));
  const click = (name: string, index = 0) => client.flushSync(() => props(name, index).onClick());

  show("fork");
  type_text("fork label");
  show("original");
  assert.equal(props("question-other-input").value, "");
  type_text("original label");
  show("fork");
  assert.equal(props("question-other-input").value, "fork label");
  click("question-button");
  assert.equal(props("question-other-input").value, "");
  show("original");
  assert.equal(props("question-other-input").value, "original label");
  click("question-button");
  click("question-option", 1);
  assert.deepEqual(calls, []);
  show("fork");
  type_text("fork color");
  click("question-button");
  assert.deepEqual(calls, [
    ["questions:answer", "original", [{ id: "msg:call:0", answer: "original label" }, { id: "msg:call:1", answer: "green" }]],
    ["questions:answer", "fork", [{ id: "msg:call:0", answer: "fork label" }, { id: "msg:call:1", answer: "fork color" }]],
  ]);
});
