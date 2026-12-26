import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ClaudeLimit } from "../shared/claude.ts";
import { bundle, install_dom, stub_components, type FakeElement } from "./dom-kit.ts";

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};

before(async () => {
  const dom = install_dom({ invoke: async () => undefined, on: () => () => {}, send: () => {} });
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { set_language } from "./src/i18n/index.ts";',
      'export { ClaudeUsageBody } from "./src/features/tools/bodies-claude-usage.tsx";',
    ],
    [stub_components("bodies-claude-usage.tsx", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  client.flushSync(() => root.unmount());
  restore();
});

const today = (hours: number, minutes: number): string => {
  const at = new Date();
  at.setHours(hours, minutes, 0, 0);
  return at.toISOString();
};

const limits: ClaudeLimit[] = [
  { window: "five_hours", model: null, used: 67, resets_at: today(18, 50) },
  { window: "week", model: null, used: 13, resets_at: null },
  { window: "week", model: "Fable", used: 5, resets_at: null },
];

const shown = (language: string) => {
  client.flushSync(() => client.set_language(language));
  client.flushSync(() => root.render(client.createElement(client.ClaudeUsageBody, { view: { kind: "claude_usage", limits } })));
  const rows = container.matching((element) => element.className === "model-prices-row");
  return rows.map((row) => row.children.map((cell) => cell.textContent));
};

test("the usage table names each limit with its percentage and reset time", () => {
  assert.deepEqual(shown("en"), [["5 hours", "67%", "18:50"], ["Week, all models", "13%", ""], ["Week, Fable only", "5%", ""]]);
  assert.deepEqual(shown("de"), [["5 Stunden", "67%", "18:50"], ["Woche, alle Modelle", "13%", ""], ["Woche, nur Fable", "5%", ""]]);
});
