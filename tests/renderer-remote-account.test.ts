import assert from "node:assert/strict";
import { test } from "node:test";
import { bundle, install_dom, stub_components } from "./dom-kit.ts";

test("the paired client shows account state and usage without desktop-only account actions", async (t) => {
  const dom = install_dom();
  t.after(() => dom.restore());
  const client = await bundle([
    'export { createElement } from "react";',
    'export { flushSync } from "react-dom";',
    'export { createRoot } from "react-dom/client";',
    'export { chatgpt_store } from "./src/state/chatgpt.ts";',
    'export { remote_client } from "./src/api/bridge.ts";',
    'export { ChatgptRow } from "./src/features/settings/panes/ChatgptRow.tsx";',
  ], [stub_components("none", {})]);
  assert.equal(client.remote_client, true);
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = client.createRoot(container);
  try {
    for (const status of ["signed_in", "signing_in", "expired", "signed_out"]) {
      for (const plan_enabled of [true, false]) {
        client.flushSync(() => {
          client.chatgpt_store.set({ status, name: null, email: "example@example.test", plan_enabled, notice_seen: true, error: null });
          root.render(client.createElement(client.ChatgptRow));
        });
        assert.match(container.textContent, /example@example\.test/);
        const buttons = container.matching((element) => element.tagName === "BUTTON");
        assert.deepEqual(buttons.map((button) => button.textContent), status === "signed_in" && plan_enabled ? ["Manage usage"] : []);
        assert.equal(container.textContent.includes("Opening ChatGPT"), status === "signing_in");
      }
    }
    client.flushSync(() => {
      client.chatgpt_store.set({ status: "expired", name: null, email: "example@example.test", plan_enabled: false, notice_seen: true, error: { code: "wrong_account", detail: "example@example.test" } });
    });
    assert.match(container.textContent, /on the PC/);
    assert.doesNotMatch(container.textContent, /Use another account/);
  } finally {
    root.unmount();
  }
});
