import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bundle, install_dom, stub_components, FakeElement } from "./dom-kit.ts";

let client: any;
let root: any;
let body: FakeElement;
let restore = () => {};
const seen: string[] = [];

before(async () => {
  const dom = install_dom({ invoke: async () => undefined, on: () => () => {}, send: () => {} });
  restore = dom.restore;
  Object.assign(globalThis, { HTMLElement: FakeElement });
  Object.assign(FakeElement.prototype, { querySelectorAll: () => [] });
  client = await bundle(
    ['export { createElement } from "react";', 'export { flushSync } from "react-dom";', 'export { createRoot } from "react-dom/client";', 'export { ConfirmDialog } from "./src/components/Dialog.tsx";'],
    [stub_components("none", {})],
  );
  body = dom.document.body;
  const container = dom.document.createElement("div");
  body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  root?.unmount();
  Reflect.deleteProperty(globalThis, "HTMLElement");
  Reflect.deleteProperty(FakeElement.prototype, "querySelectorAll");
  restore();
});

const settled = async () => {
  for (let round = 0; round < 6; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  client.flushSync(() => {});
};

const show = async (check?: () => Promise<boolean>) => {
  seen.length = 0;
  client.flushSync(() =>
    root.render(
      client.createElement(client.ConfirmDialog, {
        open: true,
        title: "Delete chat?",
        confirm_label: "Delete",
        cancel_label: "Cancel",
        on_confirm: () => seen.push("confirm"),
        on_close: () => seen.push("close"),
        children: (actions: (disabled: boolean, check?: () => Promise<boolean>) => unknown) => actions(false, check),
      }),
    ),
  );
  await settled();
  return body.matching((element) => element.nodeName === "BUTTON" && element.textContent === "Delete")[0]!;
};

const press = (button: FakeElement) => {
  const key = Object.keys(button).find((name) => name.startsWith("__reactProps$"))!;
  client.flushSync(() => (button as unknown as Record<string, { onClick: () => void }>)[key].onClick());
};

test("a confirm check that throws is logged and keeps the dialog open without confirming", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const button = await show(async () => {
    throw new Error("check broke");
  });
  press(button);
  assert.equal(button.hasAttribute("disabled"), true);
  await settled();
  assert.deepEqual(seen, []);
  assert.match(String(logged.mock.calls[0]?.arguments[1]), /check broke/);
  assert.equal(button.hasAttribute("disabled"), false);
});

test("without a check the dialog closes and confirms at the click", async () => {
  press(await show());
  assert.deepEqual(seen, ["close", "confirm"]);
});
