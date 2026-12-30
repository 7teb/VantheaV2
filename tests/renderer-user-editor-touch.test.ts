import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

const calls: string[] = [];
let client: any;
let dom: ReturnType<typeof install_dom>;
let root: any;

const props_of = (element: FakeElement): any => (element as any)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];

const press_enter = () => {
  let prevented = false;
  const area = dom.document.body.matching((element) => element.nodeName === "TEXTAREA")[0];
  client.flushSync(() => props_of(area).onKeyDown({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: false }, preventDefault: () => { prevented = true; } }));
  return prevented;
};

const open_editor = () => {
  const message = { id: "u1", role: "user", text: "first line", attachments: [], created_at: "2026-10-26T10:00:00.000Z", origin: "user" };
  client.flushSync(() => root.render(null));
  client.flushSync(() => root.render(client.createElement(client.UserEditor, { chat_id: "c1", message, on_done: () => {} })));
};

const set_pointer = (touch: boolean, fine_pointer: boolean) => client.layout_store.set({ ...client.layout_store.get(), touch, fine_pointer });

before(async () => {
  dom = install_dom({ invoke: async (name) => { calls.push(name); return undefined; }, on: () => () => {}, send: () => {} });
  client = await bundle([
    'export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";',
    'export { UserEditor } from "./src/features/chat/UserEditor.tsx";',
    'export { layout_store } from "./src/state/layout.ts";',
  ], [stub_components("none", {})]);
  const create_element = dom.document.createElement.bind(dom.document);
  dom.document.createElement = (tag) => Object.assign(create_element(tag), tag === "textarea" ? { value: "" } : {});
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

beforeEach(() => {
  calls.length = 0;
  open_editor();
});

after(() => {
  root.unmount();
  dom.restore();
});

test("Return on a touch-only device writes a new line instead of resending the message", () => {
  set_pointer(true, false);
  assert.equal(press_enter(), false);
  assert.deepEqual(calls, []);
});

test("Enter still resends with a mouse or a touch device that has one", () => {
  for (const [touch, fine_pointer] of [[false, true], [true, true]]) {
    calls.length = 0;
    set_pointer(touch, fine_pointer);
    open_editor();
    assert.equal(press_enter(), true);
    assert.deepEqual(calls, ["turn:edit"]);
  }
});
