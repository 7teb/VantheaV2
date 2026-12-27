import assert from "node:assert/strict";
import { test } from "node:test";
import { close_panel, composer_panel_store, open_panel } from "../src/state/composer-panel.ts";
import { bundle, FakeElement, install_dom, stub_components } from "./dom-kit.ts";

test("one composer panel is open at a time, for one composer key", () => {
  composer_panel_store.set(null);
  open_panel("chat-a", "memories");
  assert.deepEqual(composer_panel_store.get(), { key: "chat-a", panel: "memories" });
  open_panel("chat-a", "context");
  assert.deepEqual(composer_panel_store.get(), { key: "chat-a", panel: "context" });
  close_panel("chat-a", "memories");
  assert.deepEqual(composer_panel_store.get(), { key: "chat-a", panel: "context" });
  open_panel("chat-b", "memories");
  close_panel("chat-a", "memories");
  assert.deepEqual(composer_panel_store.get(), { key: "chat-b", panel: "memories" });
  close_panel("chat-b", "memories");
  assert.equal(composer_panel_store.get(), null);
});

test("adding a memory clears only the submitted draft and preserves edits through a retry", async (t) => {
  const submitted: unknown[] = [];
  let save!: (items: unknown[]) => void;
  let fail!: (error: Error) => void;
  const dom = install_dom({
    invoke: async (name, text) => {
      if (name === "memory:list") return [];
      assert.equal(name, "memory:add");
      submitted.push(text);
      return new Promise<unknown[]>((resolve, reject) => {
        save = resolve;
        fail = reject;
      });
    },
    on: () => () => {},
    send: () => {},
  });
  const closest = FakeElement.prototype.closest;
  t.mock.method(FakeElement.prototype, "closest", function (this: FakeElement, selector: string) {
    return selector === ".composer-slot" ? null : closest.call(this, selector);
  });
  const client = await bundle([
    'export { createElement } from "react";',
    'export { createRoot } from "react-dom/client";',
    'export { flushSync } from "react-dom";',
    'export { MemoriesPanel } from "./src/features/composer/MemoriesPanel.tsx";',
    'export { open_panel } from "./src/state/composer-panel.ts";',
  ], [stub_components("none", {})]);
  const root = client.createRoot(dom.document.body);
  t.after(() => {
    root.unmount();
    dom.restore();
  });
  const find = (name: string) => dom.document.body.matching((item) => item.className.split(" ").includes(name))[0];
  const props = (name: string) => {
    const element = find(name);
    const key = Object.keys(element).find((field) => field.startsWith("__reactProps$"));
    assert.ok(key);
    return Reflect.get(element, key);
  };
  const edit = (value: string) => client.flushSync(() => props("text-field-input").onChange({ target: { value } }));
  const submit = () => client.flushSync(() => props("memories-add").onSubmit({ preventDefault() {} }));
  const settled = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };
  client.open_panel("chat", "memories");
  client.flushSync(() => root.render(client.createElement(client.MemoriesPanel, { panel_key: "chat" })));
  edit("first");
  submit();
  edit("second");
  submit();
  assert.deepEqual(submitted, ["first"]);
  save([{ id: "one", text: "first" }]);
  await settled();
  assert.equal(find("memories-row-title").textContent, "first");
  assert.equal(props("text-field-input").value, "second");

  const logged = t.mock.method(console, "error", () => {});
  submit();
  fail(new Error("save failed"));
  await settled();
  assert.match(String(logged.mock.calls[0]?.arguments[0]), /memory:add failed/);
  assert.equal(find("memories-error").textContent, "save failed");
  assert.equal(props("text-field-input").value, "second");
  submit();
  save([{ id: "two", text: "second" }, { id: "one", text: "first" }]);
  await settled();
  assert.deepEqual(submitted, ["first", "second", "second"]);
  assert.equal(props("text-field-input").value, "");
  assert.equal(find("memories-error"), undefined);

  edit("third");
  submit();
  edit("");
  edit("third");
  save([{ id: "three", text: "third" }]);
  await settled();
  assert.equal(props("text-field-input").value, "third");
});
