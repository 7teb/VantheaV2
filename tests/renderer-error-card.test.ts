import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { TurnErrorKind } from "../shared/chat.ts";
import { bundle, FakeElement, install_dom, quiet_vx, stub_components } from "./dom-kit.ts";

const expected: Record<TurnErrorKind, string | null> = {
  rate_limited: "Retry",
  provider_unavailable: "Retry",
  unreachable: "Retry",
  stream_interrupted: "Retry",
  timeout: "Retry",
  empty_answer: "Retry",
  incomplete: "Retry",
  context_limit: "Compact now",
  too_large: null,
  policy: null,
  no_key: "Open settings",
  auth: "Open settings",
  access: "Open settings",
  credits: "Manage credits",
  not_found: null,
  bad_request: null,
  unexplained: "Retry",
  app_closed: null,
  hook: null,
  internal: "Retry",
  plan_auth: "Open settings",
  plan_limit: "Manage usage",
  plan_blocked: "Open settings",
  plan_model: null,
  claude_auth: "Open settings",
  claude_limit: "RESUME",
  claude_blocked: "Open settings",
  claude_model: null,
  claude_process: "Retry",
  claude_error: "Retry",
};

const kinds = Object.keys(expected) as TurnErrorKind[];

let client: any;
let container: FakeElement;
let root: any;
let restore = () => {};
const calls: unknown[][] = [];

before(async () => {
  const dom = install_dom({
    ...quiet_vx,
    invoke: async (name, ...args) => {
      calls.push([name, ...args]);
      return name === "turn:compact" ? { status: "nothing" } : undefined;
    },
  });
  restore = dom.restore;
  client = await bundle(
    [
      'export { createElement } from "react";',
      'export { flushSync } from "react-dom";',
      'export { createRoot } from "react-dom/client";',
      'export { ErrorCard } from "./src/features/chat/ErrorCard.tsx";',
      'export { error_looks } from "./src/features/chat/error-looks.ts";',
      'export { translate } from "./src/i18n/translate.ts";',
    ],
    [stub_components("none", {})],
  );
  container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = client.createRoot(container);
});

after(() => {
  client.flushSync(() => root.unmount());
  restore();
});

beforeEach(() => {
  calls.length = 0;
});

const render = (props: Record<string, unknown>) => client.flushSync(() => root.render(client.createElement(client.ErrorCard, props)));

const buttons = () => container.matching((element) => element.tagName === "BUTTON");

const labels = () => buttons().map((element) => element.textContent);

test("every error kind has its own title in both languages and exactly its own action", () => {
  assert.deepEqual(Object.keys(client.error_looks).sort(), [...kinds].sort());
  for (const language of ["en", "de"]) {
    const titles = kinds.map((kind) => client.translate(language, client.error_looks[kind].title));
    assert.equal(new Set(titles).size, kinds.length, language);
  }
  for (const kind of kinds) {
    render({ key: kind, error: { kind, message: "" }, on_retry: () => {}, compact_chat: "c1", resume: client.createElement("button", {}, "RESUME") });
    assert.ok(container.textContent.includes(client.translate("en", client.error_looks[kind].title)), kind);
    const action = expected[kind];
    assert.deepEqual(labels(), action === null ? [] : [action], kind);
  }
});

test("Retry and Compact now show only where the chat allows them", () => {
  render({ key: "a", error: { kind: "timeout", message: "" } });
  assert.deepEqual(labels(), []);
  render({ key: "b", error: { kind: "context_limit", message: "" } });
  assert.deepEqual(labels(), []);
});

test("Compact now compacts this chat and says when there is nothing to compact", async () => {
  render({ key: "c", error: { kind: "context_limit", message: "" }, compact_chat: "c1" });
  const [button] = buttons();
  const props_key = Object.keys(button).find((key) => key.startsWith("__reactProps$"));
  assert.ok(props_key);
  (button as unknown as Record<string, { onClick: () => void }>)[props_key].onClick();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(calls.filter(([name]) => name === "turn:compact"), [["turn:compact", "c1"]]);
  client.flushSync(() => {});
  assert.match(container.textContent, /Nothing to compact yet/);
});

test("a key that was missing when an old turn failed is not called rejected", () => {
  render({ key: "d", error: { kind: "auth", message: "No OpenRouter API key is set. Add one in Settings." } });
  assert.match(container.textContent, /OpenRouter needs an API key/);
  assert.deepEqual(labels(), ["Open settings"]);
});
